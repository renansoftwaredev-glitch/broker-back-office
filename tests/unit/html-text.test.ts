import { expect, test } from "vitest";
import { readReceived } from "@/lib/connectors/resend/inbound";
import { pageText } from "@/lib/connectors/twilio/a2p";
import { htmlToText } from "@/lib/html-text";
import { readMail } from "@/lib/outreach/replies/bounce";

// QF-3 SI1 (QA-2 findings-input.md): the three HTML-to-text passes (an inbound email, an outreach reply, a business's website for the A2P
// review) used regexes that take time with the square of the input on many "<" or many "<script": 256 KB took 18 to 37 seconds. They
// now share one helper that runs in linear time (a size cap, a tag strip whose "<" never scans past the next "<", and script, style and
// head blocks dropped in one forward pass), and still give the same text on normal email and pages.

const KB256 = 256 * 1024;
const ADVERSARIAL = [
  ["256 KB of <", "<".repeat(KB256)],
  ["256 KB of <script", "<script".repeat(KB256 / 7)],
  ["256 KB of <style and <head", "<style<head".repeat(KB256 / 11)],
  ["256 KB of closed scripts", "<script>x</script>".repeat(KB256 / 18)],
  ["1 MB of <", "<".repeat(4 * KB256)],
] as const;
const gmail = (html: string) => ({ id: "m1", payload: { mimeType: "text/html", body: { data: Buffer.from(html).toString("base64url") } } });
const timed = (run: () => unknown) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

test.each(ADVERSARIAL)("%s: the helper and all three callers finish in well under a second", (_, html) => {
  expect(timed(() => htmlToText(html))).toBeLessThan(1000);
  expect(timed(() => readReceived({ from: "ana@example.test", html }))).toBeLessThan(1000);
  expect(timed(() => readMail(gmail(html) as Parameters<typeof readMail>[0]))).toBeLessThan(1000);
  expect(timed(() => pageText(html.slice(0, 65_536)))).toBeLessThan(1000); // the A2P read is capped at 64 KB by the address guard
});

// The passes as they were before SI1, kept here to prove the outputs on normal email and pages did not change.
const before = {
  inbound: (html: string) =>
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&"),
  reply: (html: string) => {
    const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };
    return html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&(nbsp|amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name]!)
      .replace(/[ \t]+\n/g, "\n")
      .trim();
  },
  page: (html: string) =>
    html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&(#39|apos|rsquo|lsquo);/gi, "'")
      .replace(/&(quot|ldquo|rdquo);/gi, '"')
      .replace(/\s+/g, " ")
      .trim(),
};

const EMAILS = [
  `<html><head><title>Re: Hi</title><style>p { margin: 0 }</style></head><body><div>Yes please, call me tomorrow.</div><div><br></div><div>Thanks,<br>Ana</div></body></html>`,
  `<div dir="ltr">Sounds good &amp; thanks &lt;3</div><br><div class="gmail_quote"><div dir="ltr">On Mon, Bob &quot;Office&quot; wrote:<br></div></div>`,
  `<p class=MsoNormal>Hi,<o:p></o:p></p><p>We&#39;re in.&nbsp;Call&nbsp;me at 555-0100.</p><script type="text/javascript">track()</script><SCRIPT>x</SCRIPT>`,
  `<table><tr><td>Name</td><td>Dee Cole</td></tr><tr><td>Stop</td><td>STOP</td></tr></table><ul><li>one</li><li>two</li></ul><h2>Done</h2>`,
  `Plain words with no tags at all.\nSecond line.`,
];
const PAGES = [
  `<html><head><title>Acme Plumbing</title></head><body><nav><a href="/">Home</a></nav><h1>Privacy policy</h1><p>We never share your number.</p><noscript>Enable JS</noscript><footer>Reply STOP to opt out. Msg &amp; data rates may apply.</footer></body></html>`,
  `<div>Text us at <b>(312) 555-0100</b></div><style>.x{}</style><p>Terms&nbsp;&amp;&nbsp;Conditions &ldquo;quoted&rdquo; and it&rsquo;s fine</p>`,
];

// readReceived tidies the text it reads (line ends, trailing spaces, blank runs) the same way whatever its source, so the old pass's
// text goes through that same reading
test.each(EMAILS)("an inbound email keeps its text (%#)", (html) => {
  expect(readReceived({ from: "ana@example.test", html })?.body).toBe(readReceived({ from: "ana@example.test", text: before.inbound(html) })?.body);
});

test.each(EMAILS)("an outreach reply keeps its text (%#)", (html) => {
  expect(readMail(gmail(html) as Parameters<typeof readMail>[0]).text).toBe(before.reply(html));
});

test.each(PAGES)("a website keeps its words for the A2P review (%#)", (html) => {
  expect(pageText(html)).toBe(before.page(html));
});

test("the helper: blocks dropped (a <header> is not a <head>), tags out, a line per block, the common entities read once", () => {
  expect(htmlToText("<header>Top</header><head><title>t</title></head><p>a&amp;lt;b</p><SCRIPT src=x>y</SCRIPT>z")).toBe("Topa&lt;b\nz");
  expect(htmlToText("<p>it&rsquo;s &ldquo;ok&rdquo;</p>")).toBe("it's \"ok\"\n");
  expect(htmlToText("before<script>never closed <b>bold</b>")).toBe("before"); // an unclosed script hides the rest, as a browser does
  expect(htmlToText("a < b, 2 < 3")).toBe("a < b, 2 < 3"); // a "<" with no ">" after it is text
  expect(htmlToText("<b>x</b><i>y</i>", { tag: " " })).toBe(" x  y ");
  expect(htmlToText("x".repeat(300_000)).length).toBe(256 * 1024); // past 256 KB the rest is dropped before any pattern runs
});

// QF-3 fix round 1 (review I3): a capital dotted I (U+0130) lower-cases to two code units; the search must keep the text's own indexes
test("a capital dotted I before a dropped block keeps the text after it", () => {
  expect(htmlToText("<head><title>\u0130\u0130\u0130\u0130</title></head>STOP")).toBe("STOP");
  expect(htmlToText("<html><head><title>Ynt: \u0130\u015Fbirli\u011Fi \u0130\u00E7in</title></head><body><div>STOP</div></body></html>")).toBe("STOP\n");
});
