// Grant intelligence Task 22 (spec §7.1, §9.8; R2): the funder's eligibility text, sentence by sentence, each kept exactly as written; and
// the official sources a requirement review must read.
import { expect, test } from "vitest";
import { eligibilitySentences, reviewSentences, reviewSources } from "@/lib/grants/sentences";

const FIXTURE = `Eligible applicants are small businesses located in Texas.  Applicants must have 50 or fewer employees, counted as the average of the last 24 months.
• Nonprofit organizations (e.g. 501(c)(3) charities) may also apply.
- Only U.S. citizens and lawful permanent residents may own the business.
1. Funds may be used for equipment; see Sec. 4 for limits.
(b) Applications from Acme Inc. and similar firms are welcome! Questions? Email the program office.

A cost share of 25% is required ("cash or in-kind").`;

test("each sentence and list item comes back unchanged, in order, without its bullet", () => {
  const sentences = eligibilitySentences(FIXTURE);
  expect(sentences).toEqual([
    "Eligible applicants are small businesses located in Texas.",
    "Applicants must have 50 or fewer employees, counted as the average of the last 24 months.",
    "Nonprofit organizations (e.g. 501(c)(3) charities) may also apply.",
    "Only U.S. citizens and lawful permanent residents may own the business.",
    "Funds may be used for equipment; see Sec. 4 for limits.",
    "Applications from Acme Inc. and similar firms are welcome!",
    "Questions?",
    "Email the program office.",
    `A cost share of 25% is required ("cash or in-kind").`,
  ]);
  for (const s of sentences) expect(FIXTURE).toContain(s); // verbatim: a piece of the text exactly as written
});

test("no text, or only white space and bullets, has no sentence", () => {
  expect(eligibilitySentences("")).toEqual([]);
  expect(eligibilitySentences(" \n • \n\n")).toEqual([]);
  expect(eligibilitySentences("One sentence without its full stop")).toEqual(["One sentence without its full stop"]);
});

test("the review reads the record's text as its page shows it: the source's HTML as plain paragraphs, then sentences", () => {
  expect(reviewSentences("<p>Small businesses may apply.</p><ul><li>Located in Texas.</li></ul>For-profits &amp; nonprofits.")).toEqual([
    "Small businesses may apply.",
    "Located in Texas.",
    "For-profits & nonprofits.",
  ]);
  expect(reviewSentences(null)).toEqual([]);
});

test("the sources to read: the record's page, each attachment and the linked page, in that order; a link that is not https is kept, not linked", () => {
  expect(reviewSources({
    official_url: "https://example.org/grant",
    additional_info_url: "https://example.org/nofo",
    attachments: [{ name: "NOFO.pdf", url: "https://example.org/nofo.pdf" }, { name: "Old", url: "http://example.org/old" }, { url: "https://example.org/x" }, "junk"],
  })).toEqual([
    { url: "https://example.org/grant", name: "The grant's official page", link: "https://example.org/grant" },
    { url: "https://example.org/nofo.pdf", name: "NOFO.pdf", link: "https://example.org/nofo.pdf" },
    { url: "http://example.org/old", name: "Old", link: null },
    { url: "https://example.org/x", name: "Attachment 3", link: "https://example.org/x" },
    { url: null, name: "Attachment 4", link: null },
    { url: "https://example.org/nofo", name: "The linked eligibility page", link: "https://example.org/nofo" },
  ]);
});
