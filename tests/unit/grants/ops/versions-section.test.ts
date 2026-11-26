// Grant platform Phase 5 (bridge B4, fix round 1: M1, M5, M8, I3, I5, S I-2): what "Versions and client approval" says at each state of a released package.
// The real section, rendered on the server; its actions are stand-ins.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/actions/grant-versions", () => ({}));
vi.mock("@/lib/actions/grant-ops", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/" }));

import { VersionsSection } from "@/app/(app)/clients/[clientId]/grants/applications/[applicationId]/versions-section";
import { releasedVersionWords } from "@/lib/grants/ops/words";
import { textOf } from "../../actions/fake-supabase";

type Props = Parameters<typeof VersionsSection>[0];
const VERSION: Props["versions"][number] = {
  id: 31, no: 1, source: "Client package", file: "Rural-grant-client-package-v1.zip", fingerprint: "0123456789ab", status: "internal_approved", registered: "Registered Nov 25, 2026", internal: null,
  withdrawn: null, testData: false, current: true,
};
const base: Props = {
  applicationId: 5, primary: "get_client_approval", canWrite: true, archived: false, admin: true, canWithdraw: true, outsideStart: false, canRegister: true, files: [],
  documentsHref: "/d", versions: [VERSION], checklistIncomplete: false, statement: null, statementNote: null, released: null, rewrite: null, rewriteHref: "/w#send-back",
  packageHref: "/w/approve#files-heading", atReview: true, ineligible: false, canDecide: true, canRevoke: true, approvals: [], contacts: [], evidence: [], signing: [], zones: [], zone: "UTC",
};
const html = (over: Partial<Props> = {}) => renderToStaticMarkup(createElement(VersionsSection, { ...base, ...over }));
const said = (over: Partial<Props> = {}) => textOf(html(over));
const pending = { exportId: 9, next: true };

describe("VersionsSection", () => {
  it("M1: shares the package and waits for the approval at client review only", () => {
    expect(said()).toContain("share it with the client");
    expect(said()).toContain("Waiting for the client's written approval of this version.");
    const later = said({ atReview: false, packageHref: null, canDecide: false });
    expect(later).not.toContain("share it with the client");
    expect(later).not.toContain("Waiting for the client's written approval");
    expect(later).toContain("The client's approval is recorded while the application is at client review.");
  });

  it("M5: in an archived workspace the released package says it is archived, not that an owner is needed", () => {
    expect(said({ released: pending })).toContain("Use the released package");
    expect(said({ released: pending, canWrite: false, archived: true })).toContain("This grant workspace is archived, so the package cannot be used now. An owner or admin can restore the workspace.");
    expect(said({ released: pending, canWrite: false, archived: true })).not.toContain("An owner or admin needs to use the released package.");
    expect(said({ released: pending, admin: false })).toContain("An owner or admin needs to use the released package.");
  });

  it("S I-2: says in whose name the package is approved", () => {
    expect(said({ released: pending })).toContain("approved inside the agency in the name of the person who uses it");
  });

  it("I3, I5: after a release the way on is the writing, with the link, never an upload as the step", () => {
    const words = { changes: "The client asked for changes.", withdrawn: "The version the release made was withdrawn.", upload_withdrawn: "The file uploaded by hand was withdrawn.", // M-e
      unchecked: "Press Check again on its version first. If its file is gone," };
    for (const rewrite of ["changes", "withdrawn", "upload_withdrawn", "unchecked"] as const) {
      const page = html({ rewrite, primary: rewrite === "unchecked" ? "approve_inside" : "register_version", versions: [{ ...VERSION, status: rewrite === "unchecked" ? "fingerprinting" : "withdrawn", current: rewrite === "unchecked" }] });
      expect(textOf(page)).toContain(words[rewrite]);
      expect(page).toContain('href="/w#send-back"');
      expect(page).not.toMatch(/<details[^>]*open=""[^>]*>\s*<summary[^>]*>Upload/); // the upload stays lower down, closed (B4-f)
      if (rewrite === "unchecked") expect(page).toContain("Check again: version 1");
    }
    expect(html()).not.toContain("#send-back");
  });

  it("M8: with an ineligible decision nothing here asks for the client's approval", () => {
    const page = said({ ineligible: true, primary: null, canDecide: false, atReview: false, packageHref: null });
    expect(page).toContain("This customer no longer meets a hard rule of this grant, so no approval is asked for. The step at the top of the page says what to do.");
    expect(page).not.toContain("Waiting for the client's written approval");
  });
});

// M6: the Release page names the button only while it exists
describe("releasedVersionWords", () => {
  it("says what became of the released package", () => {
    expect(releasedVersionWords(null, "button")).toBe("The package is not a version of the application yet: an owner or admin uses it on the application page.");
    expect(releasedVersionWords(null, "archived")).toBe("The package is not a version of the application. This grant workspace is archived, so it cannot be used now.");
    expect(releasedVersionWords(null, "none")).toBe("The package did not become a version of the application.");
    expect(releasedVersionWords({ version_no: 2, status: "internal_approved" }, "none")).toBe("The package is version 2 of the application, approved inside the agency. The client's written approval of it is recorded on the application page.");
    for (const status of ["superseded", "withdrawn"]) expect(releasedVersionWords({ version_no: 1, status }, "button")).toBe("The package was version 1 of the application and is not the newest one now.");
    expect(releasedVersionWords({ version_no: 1, status: "registered" }, "button")).toBe("The package is version 1 of the application. An owner or admin approves it inside the agency on the application page.");
    expect(releasedVersionWords({ version_no: 1, status: "fingerprinting" }, "button")).toBe("The package is version 1 of the application. Its stored file is still to be checked on the application page.");
  });
});
