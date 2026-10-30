import { describe, expect, test } from "vitest";
import { isYelpUrl, PLACEHOLDERS, type PlaceholderContext, placeholderFamily, placeholderKeys, renderText, strayBraces } from "@/lib/automation/placeholders";

// A full context for "Northside" in America/Chicago.
const ctx = (): PlaceholderContext => ({
  client: { name: "Northside", timezone: "America/Chicago", booking_url: "https://northside.example/book", review_url: "https://northside.example/review" },
  location: { phone: "(312) 555-0147", address: "12 Main St, Chicago, IL" },
  contact: { first_name: "Ana", last_name: "Ruiz", email: "ana@example.com" },
  opportunity: { name: "Kitchen remodel", value_cents: 1250000 },
  appointment: { starts_at: "2026-10-13T14:00:00Z", video: "Google Meet: https://meet.google.com/abc-defg-hij" },
  invoice: { hosted_url: "https://invoice.example/i/123", number: "INV-0007" },
  estimate: { number: "EST-0003" },
  owner: { name: "Maria Lopez" },
  drafts: {},
  event: {},
  vars: {},
  links: { review: "https://app.example/r/eyJjIjoxLCJrIjoyfQ.tag", unsubscribe: "https://app.example/u/eyJjIjoxLCJrIjoyfQ.tag", invoice: "https://app.example/i/" + "t".repeat(43), estimate: "https://app.example/e/" + "e".repeat(43),
           reschedule: "https://app.example/b/reschedule/" + "r".repeat(43), cancel: "https://app.example/b/cancel/" + "c".repeat(43) },
});
const render = (text: string, over: Partial<PlaceholderContext> = {}) => renderText(text, { ...ctx(), ...over });
const when = (starts_at: string, timezone: string) => render("{{appointment.when}}", { appointment: { starts_at }, client: { ...ctx().client, timezone } });

describe("PLACEHOLDERS", () => {
  test("holds exactly the spec keys", () =>
    expect(Object.keys(PLACEHOLDERS).sort()).toEqual(
      [
        "appointment.when",
        "appointment.reschedule_link", // Task R5b-3
        "appointment.cancel_link", // Task R5b-3
        "appointment.video", // Task R5c-3
        "business.address",
        "business.booking_link",
        "business.name",
        "business.phone",
        "business.review_link",
        "business.timezone",
        "contact.first_name",
        "contact.last_name", // Task 85b (I19)
        "contact.email",
        "opportunity.name",
        "opportunity.value",
        "invoice.pay_link",
        "invoice.number", // Task 26
        "invoice.link", // Task 34b
        "estimate.number", // Task 36
        "estimate.link", // Task 36
        "review.link", // Task 21
        "unsubscribe.link", // Task 21
      ].sort(),
    ));

  test("owner.name is not offered to authors (EN42), and still renders: a name when there is one, else a missing value", () => {
    expect(Object.hasOwn(PLACEHOLDERS, "owner.name")).toBe(false);
    expect(render("{{owner.name}}")).toEqual({ ok: true, text: "Maria Lopez" });
    expect(render("{{owner.name}}", { owner: null })).toEqual({ ok: false, code: "MISSING_VALUE", key: "owner.name" });
  });

  test("every key has a label in words", () => {
    for (const [key, { label }] of Object.entries(PLACEHOLDERS)) expect(label, key).toMatch(/^[A-Z][A-Za-z ]+$/);
  });

  test("renders every registry key", () => {
    const expected: Record<string, string> = {
      "business.name": "Northside",
      "business.phone": "(312) 555-0147",
      "business.address": "12 Main St, Chicago, IL",
      "business.timezone": "America/Chicago",
      "business.booking_link": "https://northside.example/book",
      "business.review_link": "https://northside.example/review",
      "contact.first_name": "Ana",
      "contact.last_name": "Ruiz",
      "contact.email": "ana@example.com",
      "opportunity.name": "Kitchen remodel",
      "opportunity.value": "$12,500.00",
      "appointment.when": "Tue, Oct 13 at 9:00 AM",
      "appointment.reschedule_link": "https://app.example/b/reschedule/" + "r".repeat(43),
      "appointment.cancel_link": "https://app.example/b/cancel/" + "c".repeat(43),
      "appointment.video": "Google Meet: https://meet.google.com/abc-defg-hij",
      "invoice.pay_link": "https://invoice.example/i/123",
      "invoice.number": "INV-0007",
      "invoice.link": "https://app.example/i/" + "t".repeat(43),
      "estimate.number": "EST-0003",
      "estimate.link": "https://app.example/e/" + "e".repeat(43),
      "review.link": "https://app.example/r/eyJjIjoxLCJrIjoyfQ.tag",
      "unsubscribe.link": "https://app.example/u/eyJjIjoxLCJrIjoyfQ.tag",
    };
    for (const key of Object.keys(PLACEHOLDERS)) expect(render(`{{${key}}}`), key).toEqual({ ok: true, text: expected[key] });
  });
});

describe("renderText", () => {
  test("an empty value fails the step with MISSING_VALUE and its key", () =>
    expect(render("Book here: {{ business.booking_link }}", { client: { ...ctx().client, booking_url: null } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "business.booking_link" }));

  test("a blank first name never renders 'Hi ,'", () => {
    expect(render("Hi {{contact.first_name}},", { contact: { first_name: "  " } }).ok).toBe(false);
    expect(render("Hi {{contact.first_name}},", { contact: { first_name: "" } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "contact.first_name" });
    expect(render("Hi {{contact.first_name}},", { contact: { first_name: null } }).ok).toBe(false);
    expect(render("Hi {{contact.first_name}},", { contact: null })).toEqual({ ok: false, code: "MISSING_VALUE", key: "contact.first_name" });
  });

  test("every record can be absent: the value is missing, nothing throws", () => {
    const empty = { location: null, contact: null, appointment: null, invoice: null, owner: null };
    for (const key of ["business.phone", "business.address", "contact.first_name", "appointment.when", "owner.name"])
      expect(render(`{{${key}}}`, empty), key).toEqual({ ok: false, code: "MISSING_VALUE", key });
  });

  test("the author's text is rendered as typed, apart from the placeholders", () =>
    expect(render("  Hi {{ contact.first_name }},\n\n{{business.name}}  \n")).toEqual({ ok: true, text: "  Hi Ana,\n\nNorthside  \n" }));

  test("text with no placeholder comes back untouched, and a value is not read as a replacement pattern", () => {
    expect(render("No placeholders {single} here")).toEqual({ ok: true, text: "No placeholders {single} here" });
    expect(render("{{owner.name}}", { owner: { name: "A$&B$1" } })).toEqual({ ok: true, text: "A$&B$1" });
  });

  test("a value is substituted as it is: only a blank value is missing", () => expect(render("[{{contact.first_name}}]", { contact: { first_name: " Ana " } })).toEqual({ ok: true, text: "[ Ana ]" }));

  test("an unknown key is UNKNOWN_PLACEHOLDER", () => {
    expect(render("Hi {{contact.nickname}}")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "contact.nickname" });
    expect(render("{{}}")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "" });
    expect(render("{{Business.Name}}")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "Business.Name" });
  });

  test("braces that do not make a value fail the step instead of going out as typed", () => {
    // UNKNOWN_PLACEHOLDER, with the broken piece as the key (up to the next space, at most 40 characters)
    expect(render("Hi {{contact.first_name}, welcome")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "{{contact.first_name}," });
    expect(render("{{contact.{{business.name}}}}")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "{{contact.{{business.name}}}}" });
    expect(render("Hi contact.first_name}} there")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "}}" });
    expect(render("Hello {{ owner.name")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "{{" });
    expect(render(`x {{${"a".repeat(100)}`)).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: `{{${"a".repeat(38)}` });
  });

  test("broken braces are judged before any value, so a missing value earlier in the text does not hide them", () =>
    expect(render("{{business.phone}} {{owner.name", { location: null })).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "{{owner.name" }));

  test("single braces, and braces inside a substituted value, are plain text", () => {
    expect(render("Call {us} at {{business.phone}} {text}")).toEqual({ ok: true, text: "Call {us} at (312) 555-0147 {text}" });
    expect(render("{{owner.name}}", { owner: { name: "{{x}} }}" } })).toEqual({ ok: true, text: "{{x}} }}" });
    expect(render("{{{owner.name}}}")).toEqual({ ok: true, text: "{Maria Lopez}" });
  });

  test("a key from Object.prototype is not a placeholder", () => {
    for (const key of ["constructor", "toString", "__proto__", "draft.constructor", "event.__proto__"]) {
      const r = render(`{{${key}}}`);
      expect(r.ok, key).toBe(false);
    }
    expect(render("{{constructor}}")).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "constructor" });
  });

  test("the first problem in the text is the one reported", () =>
    expect(render("{{owner.name}} {{business.phone}} {{nope}}", { location: null })).toEqual({ ok: false, code: "MISSING_VALUE", key: "business.phone" }));

  test("business.address and business.phone come from the first location", () =>
    expect(render("{{business.phone}} / {{business.address}}", { location: { phone: "555-0100", address: "1 Elm St" } })).toEqual({ ok: true, text: "555-0100 / 1 Elm St" }));

  describe("appointment.when", () => {
    test("is local time in the client's zone", () =>
      expect(render("{{appointment.when}}", { appointment: { starts_at: "2026-10-13T14:00:00Z" } })).toEqual({ ok: true, text: "Tue, Oct 13 at 9:00 AM" }));

    test("follows daylight saving: the same clock time in winter is one hour later in UTC", () => {
      expect(when("2026-12-01T15:00:00Z", "America/Chicago")).toEqual({ ok: true, text: "Tue, Dec 1 at 9:00 AM" });
      expect(when("2026-12-01T14:00:00Z", "America/Chicago")).toEqual({ ok: true, text: "Tue, Dec 1 at 8:00 AM" });
    });

    test("takes the date from the client's zone, not UTC", () => expect(when("2026-10-13T03:00:00Z", "America/Chicago")).toEqual({ ok: true, text: "Mon, Oct 12 at 10:00 PM" }));

    test("keeps the minutes of a half-hour zone, and reads noon and midnight", () => {
      expect(when("2026-10-13T14:00:00Z", "Asia/Kolkata")).toEqual({ ok: true, text: "Tue, Oct 13 at 7:30 PM" });
      expect(when("2026-10-13T17:00:00Z", "America/Chicago")).toEqual({ ok: true, text: "Tue, Oct 13 at 12:00 PM" });
      expect(when("2026-10-13T05:05:00Z", "America/Chicago")).toEqual({ ok: true, text: "Tue, Oct 13 at 12:05 AM" });
    });

    test("uses a plain space before AM or PM, whatever the runtime's locale data says", () => {
      const r = when("2026-10-13T14:00:00Z", "America/Chicago");
      expect(r.ok && r.text).toBe("Tue, Oct 13 at 9:00 AM");
      expect(r.ok && / | /.test(r.text)).toBe(false);
    });

    test("a date that cannot be read, or a time zone that does not exist, is a missing value", () => {
      expect(when("not a date", "America/Chicago")).toEqual({ ok: false, code: "MISSING_VALUE", key: "appointment.when" });
      expect(when("2026-10-13T14:00:00Z", "Mars/Olympus")).toEqual({ ok: false, code: "MISSING_VALUE", key: "appointment.when" });
    });
  });

  describe("invoice.pay_link", () => {
    test("is the hosted invoice link", () => expect(render("{{invoice.pay_link}}")).toEqual({ ok: true, text: "https://invoice.example/i/123" }));

    test("is the link an earlier step made when there is one (vars.pay_link)", () =>
      expect(render("{{invoice.pay_link}}", { vars: { pay_link: "https://pay.example/l/abc" } })).toEqual({ ok: true, text: "https://pay.example/l/abc" }));

    // Task 26 review M8 (Task 34a): Manual makes no link, so the sentence that holds it goes, and the rest of the reminder still goes
    test("takes its sentence out when neither exists", () => {
      const chase = "Hi {{contact.first_name}}, invoice 7 is past due. You can pay it here: {{invoice.pay_link}}\n\nIf you already paid, reply to this email.";
      expect(render(chase, { invoice: { hosted_url: null } })).toEqual({ ok: true, text: "Hi Ana, invoice 7 is past due.\n\nIf you already paid, reply to this email." });
      expect(render("Pay: {{invoice.pay_link}} or call us. Thanks!", { invoice: null })).toEqual({ ok: true, text: "Thanks!" });
      expect(render("{{invoice.pay_link}}", { invoice: null })).toEqual({ ok: true, text: "" });
    });

    test("a text with a link keeps every sentence", () =>
      expect(render("Due now. Pay here: {{invoice.pay_link}}. Thanks!")).toEqual({ ok: true, text: "Due now. Pay here: https://invoice.example/i/123. Thanks!" }));
  });

  // Task C200 (EN408): the engine gives a change link only while that change is open for the appointment (a calendar of ours, its switch on,
  // before its window closes), so the line that holds a closed one is taken out, as the pay link's is, and the rest still goes
  describe("appointment.reschedule_link and appointment.cancel_link", () => {
    const mail = "Hi {{contact.first_name}}, you are booked. Call us at {{business.phone}}.\n\nTo pick a new time online: {{appointment.reschedule_link}}\nTo cancel online: {{appointment.cancel_link}}";
    const links = ctx().links!;
    const R = "https://app.example/b/reschedule/" + "r".repeat(43);
    const C = "https://app.example/b/cancel/" + "c".repeat(43);

    test("both open: both lines", () =>
      expect(render(mail)).toEqual({ ok: true, text: `Hi Ana, you are booked. Call us at (312) 555-0147.\n\nTo pick a new time online: ${R}\nTo cancel online: ${C}` }));

    test("each closed one's line is taken out on its own", () => {
      expect(render(mail, { links: { ...links, cancel: null } })).toEqual({ ok: true, text: `Hi Ana, you are booked. Call us at (312) 555-0147.\n\nTo pick a new time online: ${R}` });
      expect(render(mail, { links: { ...links, reschedule: null } })).toEqual({ ok: true, text: `Hi Ana, you are booked. Call us at (312) 555-0147.\n\nTo cancel online: ${C}` });
    });

    test("none open (no calendar, both switches off, or past the window): the message reads as it did before the links", () => {
      const before = "Hi Ana, you are booked. Call us at (312) 555-0147.";
      expect(render(mail, { links: { ...links, reschedule: null, cancel: null } })).toEqual({ ok: true, text: before });
      expect(render(mail, { links: undefined })).toEqual({ ok: true, text: before });
    });

    test("a closed link's sentence goes, the other sentences of its line stay", () =>
      expect(render("You are booked. To cancel, use {{appointment.cancel_link}} today. See you!", { links: { ...links, cancel: null } })).toEqual({ ok: true, text: "You are booked. See you!" }));
  });

  // Task R5c-3 (D22, C245): a booking with no video link leaves the line (or the sentence) out, and the message reads as it did before
  describe("appointment.video", () => {
    const text = "Hi {{contact.first_name}}, you are booked for {{appointment.when}}. {{appointment.video}}. To change it, call {{business.phone}}.";
    const mail = "Hi {{contact.first_name}}, you are booked. Call us at {{business.phone}}.\n\n{{appointment.video}}\n\nTo cancel online: {{appointment.cancel_link}}";
    const at = { starts_at: "2026-10-13T14:00:00Z" };

    test("a video booking's words, in the sentence and on the line", () => {
      expect(render(text, { appointment: { ...at, video: "Google Meet: https://meet.google.com/abc-defg-hij" } })).toEqual({
        ok: true, text: "Hi Ana, you are booked for Tue, Oct 13 at 9:00 AM. Google Meet: https://meet.google.com/abc-defg-hij. To change it, call (312) 555-0147.",
      });
      expect(render(mail, { appointment: { ...at, video: "Google Meet: https://meet.google.com/abc-defg-hij" } })).toEqual({
        ok: true, text: `Hi Ana, you are booked. Call us at (312) 555-0147.\n\nGoogle Meet: https://meet.google.com/abc-defg-hij\n\nTo cancel online: https://app.example/b/cancel/${"c".repeat(43)}`,
      });
    });

    test("none: its sentence and its line go, the rest as before", () => {
      expect(render(text, { appointment: { ...at, video: null } })).toEqual({ ok: true, text: "Hi Ana, you are booked for Tue, Oct 13 at 9:00 AM. To change it, call (312) 555-0147." });
      expect(render(mail, { appointment: at })).toEqual({ ok: true, text: `Hi Ana, you are booked. Call us at (312) 555-0147.\n\nTo cancel online: https://app.example/b/cancel/${"c".repeat(43)}` });
    });
  });

  describe("draft.<name> and event.<name>", () => {
    test("draft.<name> is an earlier AI step's text", () => expect(render("{{draft.reply}}", { drafts: { reply: "Thanks for the kind words!" } })).toEqual({ ok: true, text: "Thanks for the kind words!" }));

    test("event.<name> is a value the trigger's event carried", () => expect(render("{{event.amount}}", { event: { amount: "$120.00" } })).toEqual({ ok: true, text: "$120.00" }));

    test("a name the context does not hold is a missing value, a blank one too", () => {
      expect(render("{{draft.reply}}")).toEqual({ ok: false, code: "MISSING_VALUE", key: "draft.reply" });
      expect(render("{{event.amount}}", { event: { amount: " " } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "event.amount" });
    });

    test("a family with no name is an unknown key, and draft values do not answer for event keys", () => {
      expect(render("{{draft.}}", { drafts: { "": "x" } })).toEqual({ ok: false, code: "UNKNOWN_PLACEHOLDER", key: "draft." });
      expect(render("{{event.reply}}", { drafts: { reply: "x" } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "event.reply" });
    });
  });
});

describe("placeholderKeys", () => {
  test("lists the keys in the text, whitespace inside the braces allowed, each once in the order first seen", () =>
    expect(placeholderKeys("Hi {{contact.first_name}}, {{ business.name }} {{business.phone}} {{  contact.first_name  }}")).toEqual(["contact.first_name", "business.name", "business.phone"]));

  test("finds nothing in text without placeholders", () => {
    expect(placeholderKeys("")).toEqual([]);
    expect(placeholderKeys("Call {us} or {{ us")).toEqual([]);
  });

  test("a malformed placeholder is still listed, so it can be refused", () => expect(placeholderKeys("a {{}} b {{ }} c {{two words}}")).toEqual(["", "two words"]));

  test("is stateless between calls", () => {
    expect(placeholderKeys("{{a}}")).toEqual(["a"]);
    expect(placeholderKeys("{{a}}")).toEqual(["a"]);
  });
});

describe("strayBraces", () => {
  test("is null for text whose braces all make values, or are single", () => {
    for (const text of ["", "plain", "Hi {{contact.first_name}}", "{{a}}{{b}}", "{x} {{a}} {y}", "{{{a}}}", "{{ }}", "{{}}"]) expect(strayBraces(text), text).toBeNull();
  });

  test("names the first {{ or }} left over, with the text after it up to a space", () => {
    expect(strayBraces("Hi {{contact.first_name},")).toBe("{{contact.first_name},");
    expect(strayBraces("a }} b {{")).toBe("}}");
    expect(strayBraces("{{a}} then {{b")).toBe("{{b");
    expect(strayBraces("two\nlines {{open\nnext")).toBe("{{open");
  });

  test("is stateless between calls", () => {
    expect(strayBraces("{{a")).toBe("{{a");
    expect(strayBraces("{{a")).toBe("{{a");
  });
});

describe("placeholderFamily", () => {
  test("names the family and the name of a draft or event key", () => {
    expect(placeholderFamily("draft.reply")).toEqual({ family: "draft", name: "reply" });
    expect(placeholderFamily("event.invoice_number")).toEqual({ family: "event", name: "invoice_number" });
    expect(placeholderFamily("event.review.rating")).toEqual({ family: "event", name: "review.rating" });
  });

  test("is null for anything else", () => {
    for (const key of ["business.name", "draft", "draft.", "drafts.x", "Draft.x", ""]) expect(placeholderFamily(key), key).toBeNull();
  });
});

describe("the links of Task 21", () => {
  test("review.link needs the client's review link; neither link is made outside the engine", () => {
    expect(render("{{review.link}}", { client: { ...ctx().client, review_url: null } })).toEqual({ ok: false, code: "MISSING_VALUE", key: "review.link" });
    expect(render("{{review.link}} {{unsubscribe.link}}", { links: undefined })).toEqual({ ok: false, code: "MISSING_VALUE", key: "review.link" });
    expect(render("{{unsubscribe.link}}", { links: undefined })).toEqual({ ok: false, code: "MISSING_VALUE", key: "unsubscribe.link" });
    expect(render("{{invoice.link}}", { links: undefined })).toEqual({ ok: false, code: "MISSING_VALUE", key: "invoice.link" }); // Task 34b: no sent invoice
  });
  // Task 100 fix round 1 (I6): a Yelp review link saved before the guard is never used: the ask fails closed as with no link
  test("a Yelp review link counts as no review link", () => {
    for (const url of ["https://www.yelp.com/biz/northside", "https://m.yelp.com/x", "https://yelp.co.uk/x"]) expect(isYelpUrl(url), url).toBe(true);
    for (const url of ["https://g.page/r/abc/review", "https://example.com/yelp", "https://notyelp.com/x", null, "", "not a url"]) expect(isYelpUrl(url), String(url)).toBe(false);
    const yelp = { client: { ...ctx().client, review_url: "https://www.yelp.com/biz/northside" } };
    expect(render("{{review.link}}", yelp)).toEqual({ ok: false, code: "MISSING_VALUE", key: "review.link" });
    expect(render("{{business.review_link}}", yelp)).toEqual({ ok: false, code: "MISSING_VALUE", key: "business.review_link" });
  });
});
