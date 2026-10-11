// "Describe it" (engine Task 18): a sentence becomes a draft workflow through a generator that is plugged in, not built in. Whatever a
// generator returns is only a candidate: it must pass the same strict schema as a workflow built by hand, and it is saved switched off for
// the person to read and fix before anything runs.
// TODO(2b): the real generator (the Claude panel) is an AI feature. Gate it by the plan's AI tier (requireModule, from the plans build) and
// meter it with usage_take (ai_messages), as the plans spec says, in the action that calls draftFromSentence.
import { listActions, listTriggers } from "./catalog";
import { GOAL_EVENTS, parseDefinition, type PublishError, type WorkflowDefinition } from "./definition";
import { PLACEHOLDERS } from "./placeholders";
import { publishErrors } from "./publish-check";
import type { ParamField } from "./registry";

// What a generator may build with: read from the registry, so a connector's actions reach it with no change here.
export type DescribeCatalog = {
  triggers: { kind: string; label: string }[];
  actions: { kind: string; label: string; fields: ParamField[] }[];
  placeholders: string[];
  goals: string[];
};

// Returns the candidate workflow (anything: it is checked on the way out).
export type DraftGenerator = (sentence: string, catalog: DescribeCatalog) => Promise<unknown>;

export const DESCRIBE_IT_MAX_CHARS = 500;

export function describeCatalog(): DescribeCatalog {
  return {
    triggers: listTriggers().map(({ kind, label }) => ({ kind, label })),
    // copies, so a generator that changes what it was given cannot change the builder or the publish check
    actions: listActions().map(({ kind, label, fields }) => ({ kind, label, fields: fields.map((field) => ({ ...field, ...(field.options && { options: [...field.options] }) })) })),
    placeholders: Object.keys(PLACEHOLDERS), // the values an author may insert (EN42: not the render-only owner name)
    goals: [...GOAL_EVENTS],
  };
}

// Plain words for the person: no tool is named (a generator's own message is shown as it is).
export class DescribeItUnavailable extends Error {
  constructor(message = "Describe it is not available yet.") {
    super(message);
    this.name = "DescribeItUnavailable";
  }
}

export const notConfigured: DraftGenerator = async () => {
  throw new DescribeItUnavailable();
};

const refused = (code: string, message: string) => ({ ok: false as const, errors: [{ nodeId: null, code, message }] });

// `warnings`: what the publish check would say about the draft (a draft saves with them; the person fixes them before publishing).
export async function draftFromSentence(
  sentence: string,
  generate: DraftGenerator,
): Promise<{ ok: true; draft: WorkflowDefinition; warnings: PublishError[] } | { ok: false; errors: PublishError[] }> {
  const text = sentence.trim();
  if (!text) return refused("SENTENCE_EMPTY", "Describe what the workflow should do.");
  if (text.length > DESCRIBE_IT_MAX_CHARS) return refused("SENTENCE_TOO_LONG", `Use ${DESCRIBE_IT_MAX_CHARS} characters or fewer.`);

  let raw: unknown;
  try {
    raw = await generate(text, describeCatalog());
  } catch (error) {
    if (error instanceof DescribeItUnavailable) return refused("DESCRIBE_UNAVAILABLE", error.message);
    throw error;
  }
  const parsed = parseDefinition(raw, "strict");
  return parsed.ok ? { ok: true, draft: parsed.def, warnings: publishErrors(parsed.def) } : { ok: false, errors: parsed.errors };
}
