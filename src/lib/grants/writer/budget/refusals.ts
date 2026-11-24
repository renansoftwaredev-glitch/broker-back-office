// Grant writer Phase 4 Task 14 fix round 1 (review M4): the budget writers refuse a form fault with 22023 and a hint naming the field or rule
// (grant_budget_* in supabase/migrations/20261124100390_grants_writer_budget.sql). Here are the words for each hint, and, for a field of
// a line, the action's field path, so the page shows the words beside that field. tests/unit/actions/grant-budget.test.ts checks every
// hint the migration raises has words here. Pure: it lives outside the "use server" file, which may export only actions.

export const BUDGET_REFUSALS: Record<string, { field?: string; words: string }> = {
  // a line's fields
  period: { field: "line.period", words: "Choose a period this budget has." },
  position: { field: "line.position", words: "Use a position from 1 to 500." },
  quantityUnit: { field: "line.quantityUnit", words: "Say what the quantity counts in 100 characters or fewer." }, // Task 15 fix round 1 (I2)
  quantityHundredths: { field: "line.quantityHundredths", words: "Enter the quantity in whole hundredths, from 0 to 100,000,000 (2.5 is 250)." },
  unitCostCents: { field: "line.unitCostCents", words: "Enter the unit cost in whole cents, up to $10,000,000." },
  indirectRateBp: { field: "line.indirectRateBp", words: "Enter the rate in whole basis points, up to 100,000 (10 percent is 1,000)." },
  description: { field: "line.description", words: "Say what the line pays for, in 1 to 300 characters." },
  justification: { field: "line.justification", words: "Use 1,000 characters or fewer." },
  basis_ref: { field: "line.basisRefKey", words: "A confirmed fact or a rule the funder states needs its source; a staff entry or an amount for the client to provide has none." },
  basis_fact: { field: "line.basisRefKey", words: "Choose one of the client's confirmed facts as where the amount comes from." },
  basis_quote: { field: "line.basisRefKey", words: "Choose a rate or amount the funder's documents state as where the amount comes from." },
  indirect_only: { field: "line.indirectRateBp", words: "Only an indirect cost line has a rate and base categories." },
  indirect_base: { field: "line.indirectBaseCategories", words: "Choose each direct cost category at most once." },
  // a line as a whole, and the budget
  id: { words: "This line is not in this budget. Open the budget again." },
  line: { words: "This line is not in this budget. Open the budget again." },
  form: { words: "What was sent is not in the expected form. Open the budget again." },
  updated_at: { words: "Open the budget again before changing this line." },
  lines_max: { words: "A budget has at most 500 lines." },
  total_max: { words: "This line would take the budget's total past what can be added up exactly. Check its quantity and unit cost." },
  periods: { words: "A budget has 1 to 10 periods." },
  not_current: { words: "A newer budget replaced this one. Open the budget again." },
  // Task 15: a proposed structure
  has_lines: { words: "A proposed structure is a budget's first lines. This budget has lines already." },
  // links and confirmation
  links: { words: "These links are not in the expected form. Open the budget again." },
  link_sentence: { words: "Link sentences of this application's current text." },
  no_line: { words: "Add a line before confirming the budget." },
  notes: { words: "Give each note 10 to 1,000 characters." },
  note_missing: { words: "Give each line the narrative does not explain a note saying the budget justification explains it, and give no other line one." },
};
