// Task DS-4 (demo-sprint-spec.md §4.5): what the website pre-fill keeps of the reader's answer. Hours are a day 0 to 6 with HH:MM opens and
// closes, closing after opening, no overlap, at most 3 a day and 14 in all; services at most 8 of 60 characters or fewer, each passing the
// receptionist's word checks; the area at most 160 characters, passing them too. Anything else is dropped, never the whole answer. The links
// read after the home page are the site's own pages about services, hours, contact, about or the area, at most 2.
import { describe, expect, test } from "vitest";
import { keptFacts, siteLinks } from "@/lib/demo/prefill";

const BUSINESS = "Valley Heating";
const facts = (part: Partial<Parameters<typeof keptFacts>[0]>) => keptFacts({ hours: [], services: [], area: "", ...part }, BUSINESS);

describe("keptFacts", () => {
  test("keeps good hours as the hours form takes them", () => {
    expect(facts({ hours: [{ day: 1, opens: "08:00", closes: "17:00" }, { day: 6, opens: "09:00", closes: "12:30" }] }).hours).toEqual([
      { weekday: 1, opens: "08:00", closes: "17:00" },
      { weekday: 6, opens: "09:00", closes: "12:30" },
    ]);
  });

  test("drops bad times: a day out of range, not HH:MM, closing before opening, an overlap, a fourth range a day, past 14", () => {
    const bad = [
      { day: 7, opens: "08:00", closes: "17:00" },
      { day: -1, opens: "08:00", closes: "17:00" },
      { day: 1.5, opens: "08:00", closes: "17:00" },
      { day: 1, opens: "8am", closes: "5pm" },
      { day: 1, opens: "24:00", closes: "25:00" },
      { day: 1, opens: "17:00", closes: "08:00" },
      { day: 1, opens: "09:00", closes: "09:00" },
    ];
    expect(facts({ hours: bad }).hours).toEqual([]);
    expect(facts({ hours: [{ day: 2, opens: "08:00", closes: "12:00" }, { day: 2, opens: "11:00", closes: "15:00" }] }).hours).toEqual([{ weekday: 2, opens: "08:00", closes: "12:00" }]);
    const four = ["06:00", "08:00", "10:00", "12:00"].map((opens, i) => ({ day: 3, opens, closes: `0${7 + 2 * i}:00`.slice(-5) }));
    expect(facts({ hours: four }).hours).toHaveLength(3);
    const many = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [{ day, opens: "06:00", closes: "07:00" }, { day, opens: "08:00", closes: "09:00" }, { day, opens: "10:00", closes: "11:00" }]);
    expect(facts({ hours: many }).hours).toHaveLength(14);
  });

  test("keeps up to 8 services, once each, trimmed", () => {
    const names = ["  Furnace repair ", "furnace repair", "AC tune-up", "Heat pumps", "Boilers", "Ductless", "Water heaters", "Air quality", "Thermostats", "Ducts"];
    expect(facts({ services: names }).services).toEqual(["Furnace repair", "AC tune-up", "Heat pumps", "Boilers", "Ductless", "Water heaters", "Air quality", "Thermostats"]);
  });

  test("drops a service with an amount, a link, a phone number or a promise, a long one and a blank one", () => {
    const names = ["Furnace repair from $89", "Book at valleyheat.com", "Call 610-555-0142", "Guaranteed results", "x".repeat(61), "   ", "Boilers"];
    expect(facts({ services: names }).services).toEqual(["Boilers"]);
  });

  test("keeps a plain area and drops one with a link, an amount, a control character or over 160 characters", () => {
    expect(facts({ area: " Allentown, Bethlehem and Easton " }).area).toBe("Allentown, Bethlehem and Easton");
    for (const area of ["See valleyheat.com/areas", "Free trip within $50 of town", "Allentown\u0000Easton", "a".repeat(161), ""]) expect(facts({ area }).area).toBeNull();
  });
});

describe("siteLinks", () => {
  const home = "https://valleyheat.example/";
  const link = (href: string, text = "") => ({ href, text });

  test("the site's own pages about services, hours, contact, about or the area, at most 2, once each", () => {
    expect(
      siteLinks(home, [
        link("https://valleyheat.example/blog", "Blog"),
        link("https://valleyheat.example/services", "What we do"),
        link("https://valleyheat.example/services#top", "Services"),
        link("https://www.valleyheat.example/x", "Contact us"),
        link("https://valleyheat.example/about", "About"),
      ]),
    ).toEqual(["https://valleyheat.example/services", "https://www.valleyheat.example/x"]);
  });

  test("never another site, the home page itself, or a link with nothing wanted in its path or words", () => {
    expect(
      siteLinks(home, [
        link("https://facebook.com/valleyheat", "Contact us on Facebook"),
        link("https://other.example/services", "Services"),
        link("https://valleyheat.example/", "Home: hours"),
        link("https://valleyheat.example/careers", "Join us"),
      ]),
    ).toEqual([]);
  });
});
