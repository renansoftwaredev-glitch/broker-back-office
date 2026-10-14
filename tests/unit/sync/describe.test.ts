import { expect, test } from "vitest";
import { countsSummary, directionLabel, modeLabel, phaseLabel, statusLabel } from "@/lib/sync/describe";

// How the Sync screen words a job: pure text from the job's columns.

test("labels", () => {
  expect(directionLabel("export")).toBe("Export to GoHighLevel");
  expect(directionLabel("import")).toBe("Import from GoHighLevel");
  expect(modeLabel("contacts_only")).toBe("Contacts only");
  expect(modeLabel("full")).toBe("Full");
  expect(statusLabel("queued")).toBe("Queued");
  expect(statusLabel("cancelled")).toBe("Cancelled");
  expect(statusLabel("unheard-of")).toBe("unheard-of"); // an unknown value is shown as it is, not hidden
});

test("phaseLabel reads the cursor: not started, a phase by name, finished", () => {
  expect(phaseLabel(null, "queued")).toBe("Not started");
  expect(phaseLabel({ phase: "contacts", afterId: 12 }, "running")).toBe("Contacts");
  expect(phaseLabel({ phase: "tasks_notes", afterId: null }, "running")).toBe("Tasks and notes");
  expect(phaseLabel({ phase: "done", afterId: null }, "done")).toBe("Finished");
  expect(phaseLabel({ phase: "contacts", afterId: 3 }, "failed")).toBe("Stopped in contacts");
  expect(phaseLabel({ phase: "contacts", afterId: 3 }, "cancelled")).toBe("Stopped in contacts");
  expect(phaseLabel("not a cursor", "running")).toBe("Not started");
  expect(phaseLabel({ phase: "mystery", afterId: null }, "running")).toBe("mystery");
});

test("countsSummary: one line per phase that started, in the order they ran, with what happened to its records", () => {
  const counts = {
    fields: { created: 2, updated: 0, mapped: 1, skipped: 0, failed: 0 },
    contacts: { created: 10, updated: 3, mapped: 0, skipped: 1, failed: 2 },
  };
  expect(countsSummary(counts)).toEqual([
    { phase: "Fields", text: "2 created, 1 matched" },
    { phase: "Contacts", text: "10 created, 3 updated, 1 skipped, 2 failed" },
  ]);
  expect(countsSummary({ contacts: { created: 0, updated: 0, mapped: 0, skipped: 0, failed: 0 } })).toEqual([{ phase: "Contacts", text: "nothing to do" }]);
  expect(countsSummary({})).toEqual([]);
  expect(countsSummary(null)).toEqual([]);
  expect(countsSummary("bad")).toEqual([]);
  expect(countsSummary({ contacts: { created: "many" } })).toEqual([{ phase: "Contacts", text: "nothing to do" }]); // a malformed entry counts as zero
});
