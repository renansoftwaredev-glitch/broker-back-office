"use client";

import { Search } from "lucide-react";
import { FilterForm } from "@/components/filter-form";
import { SelectField, TextField } from "@/components/text-field";

// The Grant Finder's filters (spec §10): the full-text search, the status checkboxes and "Show other funding types" in view, the rest under
// More filters (open on arrival when one of them applies). A GET form through FilterForm, so the filters stay in the address and apply as
// they change; the amounts are text fields with a numeric keypad, so they apply after a pause in typing, as the search does.
export type FinderFilterValues = {
  q: string; status: string[]; applicant: string; instrument: string; funder: string; closes_within_days: string; amount_min: string; amount_max: string;
  cost_sharing: string; aln: string; source: string; other_types: boolean; services: boolean;
};
type Option = readonly [value: string, words: string];

export function FinderFilters({ action, values, statuses, applicants, instruments, sources, filtered, result, quiet }: {
  action: string;
  values: FinderFilterValues;
  statuses: readonly Option[];
  applicants: readonly Option[];
  instruments: readonly Option[];
  sources: readonly Option[];
  filtered: boolean;
  result: string;
  quiet: boolean;
}) {
  const more = [values.applicant, values.instrument, values.funder, values.closes_within_days, values.amount_min, values.amount_max, values.cost_sharing, values.aln, values.source].some(Boolean);
  return (
    <FilterForm action={action} label="Find grants" filtered={filtered} result={result} quiet={quiet} className="card p-4 max-md:p-3">
      <div className="relative min-w-0 basis-full">
        <label htmlFor="finder-q" className="sr-only">Search grants</label>
        <Search aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
        <input
          id="finder-q"
          name="q"
          type="search"
          autoComplete="off"
          maxLength={200}
          placeholder="Search titles, funders and descriptions"
          defaultValue={values.q}
          className="h-9 w-full rounded-md border border-input bg-card pr-3 pl-8 text-sm placeholder:text-muted-foreground"
        />
      </div>
      <fieldset className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-2">
        <legend className="mb-1.5 text-sm font-medium">Status</legend>
        {statuses.map(([value, words]) => (
          <label key={value} className="flex min-h-6 items-center gap-2 text-sm">
            <input type="checkbox" name="status" value={value} defaultChecked={values.status.includes(value)} className="size-4 accent-primary" />
            {words}
          </label>
        ))}
      </fieldset>
      {/* FR-3 (L16): label and hint as one text, so a phone wraps the hint under the label */}
      <label className="flex min-h-6 basis-full items-start gap-2 text-sm">
        <input type="checkbox" name="other_types" defaultChecked={values.other_types} className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span>Show other funding types <span className="text-muted-foreground">(loans, contracts and other funding that is not a grant)</span></span>
      </label>
      {/* Task 47 (spec §12.6): only the programs that pay for what we sell, ranked as without it */}
      <label className="flex min-h-6 basis-full items-start gap-2 text-sm">
        <input type="checkbox" name="services" value="1" defaultChecked={values.services} className="mt-0.5 size-4 shrink-0 accent-primary" />
        <span>May cover our services <span className="text-muted-foreground">(programs that pay for what we sell)</span></span>
      </label>
      <details open={more} className="group basis-full">
        <summary className="w-fit cursor-pointer text-sm font-medium underline-offset-2 hover:underline">More filters</summary>
        <div className="grid min-w-0 gap-3 pt-3 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField label="Applicant type" id="finder-applicant" name="applicant" defaultValue={values.applicant}>
            <option value="">Any applicant type</option>
            {applicants.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
          </SelectField>
          <SelectField label="Funding type" id="finder-instrument" name="instrument" defaultValue={values.instrument}>
            <option value="">Any funding type</option>
            {instruments.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
          </SelectField>
          <TextField label="Funder" id="finder-funder" name="funder" type="text" autoComplete="off" maxLength={200} defaultValue={values.funder} placeholder="Part of the funder's name" />
          <SelectField label="Closes within" id="finder-closes" name="closes_within_days" defaultValue={values.closes_within_days}>
            <option value="">Any close date</option>
            {["7", "14", "30", "60", "90"].map((d) => <option key={d} value={d}>{`${d} days`}</option>)}
          </SelectField>
          <TextField label="Award at least (dollars)" id="finder-min" name="amount_min" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.amount_min} />
          <TextField label="Award at most (dollars)" id="finder-max" name="amount_max" type="text" inputMode="numeric" autoComplete="off" defaultValue={values.amount_max} />
          <SelectField label="Cost sharing" id="finder-cost" name="cost_sharing" defaultValue={values.cost_sharing}>
            <option value="">Either</option>
            <option value="required">Required</option>
            <option value="none">Not required</option>
          </SelectField>
          <TextField label="Assistance Listing number" id="finder-aln" name="aln" type="text" autoComplete="off" maxLength={6} defaultValue={values.aln} placeholder="10.080" />
          <SelectField label="Source" id="finder-source" name="source" defaultValue={values.source}>
            <option value="">Every source</option>
            {sources.map(([value, words]) => <option key={value} value={value}>{words}</option>)}
          </SelectField>
        </div>
      </details>
    </FilterForm>
  );
}
