import { LINK_COPY } from "@/lib/funding/link-copy";
import type { HeldGroup } from "./held";

// The boxes ticked on step 1 and held until the applicant goes on from the emailed link (Task F1-4, funding spec §11.4, §13.2 item 5; C419,
// EN673 (4)): each ticked, in its own words (the texts box with §10's opt-in words), with one line saying they are not confirmed yet. Step 2
// and the preferences show them the same way. Each box is `held-<key>`: ticked, it says yes; unticked, the form's save says no for it. `hint`
// says when that happens: step 2's Continue confirms the boxes left ticked, the preferences' save writes every box at once (EN707 M3).
export function HeldBoxes({ idPrefix, held, hint = LINK_COPY.heldHint }: { idPrefix: string; held: readonly HeldGroup[]; hint?: string }) {
  if (held.length === 0) return null;
  return (
    <fieldset aria-describedby={`${idPrefix}-held-hint`} className="flex min-w-0 flex-col gap-1 rounded-lg border bg-surface-2 p-4">
      <legend className="float-left mb-1 text-sm font-semibold">{LINK_COPY.heldLegend}</legend>
      <p id={`${idPrefix}-held-hint`} className="meta clear-left">
        {hint}
      </p>
      {held.map((group) => (
        <label key={group.key} htmlFor={`${idPrefix}-held-${group.key}`} className="flex min-h-11 items-start gap-3 py-1.5 text-sm sm:min-h-8">
          <input id={`${idPrefix}-held-${group.key}`} type="checkbox" name={`held-${group.key}`} defaultChecked className="mt-0.5 size-5 shrink-0" />
          <span>{group.words}</span>
        </label>
      ))}
    </fieldset>
  );
}
