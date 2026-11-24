"use client";

import { type FormEvent, useId, useState } from "react";
import { FocusedError } from "@/components/focused-error";
import { FormError, SelectField, TextAreaField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { stopEnterSubmit, useSubmit } from "@/components/use-submit";
import { approveAiRule, recordAiRule, supersedeAiRule } from "@/lib/actions/grant-research";
import { AI_RULES, type AiUseRule, LINK_ONLY_RULES, RULE_WORDS } from "@/lib/grants/research/ai-rule";

export type RuleDocument = { id: number; title: string; linkOnly: boolean; funderId?: number };
export type RuleTarget = { opportunityId: number } | { funders: { id: number; name: string; chain: number[] }[] };

// "Record this funder's AI rule" (spec §8.4, §15.10): what the funder's rule says, the official document that says it and the sentence,
// pasted as the document writes it (the action normalizes curly marks and line breaks, and the database checks the words, GR031). A document
// whose text is not stored (link only) backs only a rule that limits AI, confirmed by the person recording it (T15-e), so only those two
// rules are offered for it, and no sentence (spec §7.2 keeps none from it: Gate 3A I-1) and no disclosure wording are asked. The funder's
// own disclosure words are asked for only with a disclosure rule. On Sources (`funders`), the platform owner names the funder first, and only that funder's documents (or those of a body above it) are
// offered. `replacing`: the rule this one replaces (supersedeAiRule), with the reason; it is in force at once. Once saved, the page refreshes
// with the rule waiting (or in force) and the words stay in a status line here. `suggested` (Task 26, spec §8.4): the funder's own sentence on
// AI-written text that the research found, with its document, filled in for the person to check.
export function AiRuleForm({ clientId, target, documents, replacing, name, savedWords, suggested }: {
  clientId: number;
  target: RuleTarget;
  documents: readonly RuleDocument[];
  replacing?: number;
  name: string;
  savedWords: string;
  suggested?: { documentId: number; quote: string };
}) {
  const uid = useId();
  const id = (field: string) => `${uid}${field}`;
  const { formRef, busy, error, fieldErrors, submit } = useSubmit();
  const funders = "funders" in target ? target.funders : null;
  const [funderId, setFunderId] = useState(funders?.[0]?.id ?? 0);
  const chain = funders?.find((f) => f.id === funderId)?.chain ?? [];
  const offered = funders ? documents.filter((d) => d.funderId !== undefined && chain.includes(d.funderId)) : documents;
  const [documentId, setDocumentId] = useState(suggested?.documentId ?? 0);
  const chosen = offered.find((d) => d.id === documentId) ?? offered[0] ?? null;
  const [rule, setRule] = useState<AiUseRule | "">("");
  const [done, setDone] = useState("");
  const rules = chosen?.linkOnly ? LINK_ONLY_RULES : AI_RULES;
  const disclosure = (rule === "disclosure_required" || rule === "disclosure_encouraged") && !chosen?.linkOnly;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const get = (field: string) => String(form.get(id(field)) ?? "");
    setDone("");
    const fields = { client_id: clientId, rule: rule as AiUseRule, item_id: chosen?.id ?? 0, quote: chosen?.linkOnly ? null : get("quote"), disclosure_text: disclosure ? get("disclosure") : null };
    const saved = await submit(() =>
      replacing
        ? supersedeAiRule({ ...fields, id: replacing, note: get("note") })
        : recordAiRule({ ...fields, ...("opportunityId" in target ? { opportunity_id: target.opportunityId } : { funder_id: funderId }) }),
    );
    if (saved) {
      formRef.current?.reset();
      setRule("");
      setDone(savedWords);
    }
  }

  const err = (field: string) => fieldErrors[field];
  if (funders && funders.length === 0) return <p className="text-sm text-muted-foreground">No funder is recorded yet.</p>;
  return (
    // FR-3 (L38): "Recorded" goes once the form is used again, so it never stands beside a new, empty rule as if that one were saved
    <form ref={formRef} aria-label={name} onSubmit={(event) => void onSubmit(event)} onKeyDown={stopEnterSubmit} onChange={() => setDone("")} noValidate className="flex max-w-2xl flex-col gap-4">
      {funders && replacing === undefined && (
        <SelectField label="Funder" id={id("funder")} value={funderId} onChange={(e) => { setFunderId(Number(e.target.value)); setDocumentId(0); setRule(""); }}>
          {funders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </SelectField>
      )}
      {offered.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {funders ? "This funder has no shared official document to quote yet. Add it on Knowledge first." : "No official document of this grant is read yet. Choose Research this funder, then record the rule from its documents."}
        </p>
      ) : (
        <>
          <SelectField
            label="The official document that says it"
            id={id("document")}
            value={chosen?.id ?? ""}
            onChange={(e) => {
              const next = offered.find((d) => d.id === Number(e.target.value));
              setDocumentId(Number(e.target.value));
              if (next?.linkOnly && rule && !LINK_ONLY_RULES.includes(rule)) setRule(""); // a link-only document backs only a limiting rule
            }}
            error={err("item_id")}
            hint={chosen?.linkOnly ? "Its text is not stored, so none of its words are kept with the rule. By recording the rule you confirm the document says it. Only a rule that limits AI can be recorded from it." : undefined}
          >
            {offered.map((d) => <option key={d.id} value={d.id}>{d.title}{d.linkOnly ? " (text not stored)" : ""}</option>)}
          </SelectField>
          <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={err("rule") ? id("rule-error") : undefined}>
            <legend className="mb-1 text-sm font-medium">What the funder&apos;s rule says</legend>
            {rules.map((r) => (
              <label key={r} className="flex min-h-6 items-start gap-2 text-sm">
                <input type="radio" name={id("rule")} value={r} checked={rule === r} onChange={() => setRule(r)} className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0">
                  <span className="font-medium">{RULE_WORDS[r].label}</span>
                  <span className="block text-muted-foreground">{RULE_WORDS[r].tip}</span>
                </span>
              </label>
            ))}
            <FormError id={id("rule-error")} message={err("rule") ?? null} />
          </fieldset>
          {!chosen?.linkOnly && (
            <TextAreaField
              label="The sentence that says it"
              id={id("quote")}
              maxLength={2000}
              defaultValue={suggested?.quote}
              hint="Copy the whole sentence exactly as the document writes it: at least 4 words."
              error={err("quote")}
            />
          )}
          {disclosure && (
            <TextAreaField
              label="The funder's own words for the disclosure (optional)"
              id={id("disclosure")}
              maxLength={2000}
              hint="Copied exactly from the same document. These are the words the client is given."
              error={err("disclosure_text")}
            />
          )}
          {replacing !== undefined && <TextAreaField label="Why the rule changed (required)" id={id("note")} maxLength={1000} error={err("note")} />}
          <FocusedError id={id("error")} message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="outline" focusableWhenDisabled disabled={busy}>{busy ? "Saving…" : replacing ? "Replace the rule" : "Record the rule"}</Button>
            <p role="status" className="text-sm empty:sr-only">{done}</p>
          </div>
        </>
      )}
    </form>
  );
}

// Approve a waiting rule (an owner or admin for a grant-level rule, the platform owner for a funder-level one: the page offers it only to
// them, and the database checks again). The page refreshes with the rule in force.
export function ApproveRule({ clientId, ruleId, label }: { clientId: number; ruleId: number; label: string }) {
  const { busy, error, submit } = useSubmit();
  return (
    <div className="flex flex-col gap-1.5">
      <Button type="button" variant="outline" size="sm" className="w-fit" focusableWhenDisabled disabled={busy} aria-label={`Approve the rule: ${label}`}
        onClick={() => void submit(() => approveAiRule({ client_id: clientId, id: ruleId }))}>
        {busy ? "Approving…" : "Approve"}
      </Button>
      <FormError id={`approve-rule-${ruleId}-error`} message={error} />
    </div>
  );
}
