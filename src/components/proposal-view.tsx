import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import { FOUND_TITLE, NO_GUARANTEE_YET, NO_SOFTWARE, NO_TIME, NOT_COUNTED, PLANNED_HEADING, PROOF_TITLE, SECTION_TITLES, type PlanOption, type ProposalContent } from "@/lib/proposals/build";
import { labelWord, pct, showValue, usd, type Estimate, type Labelled, type Range } from "@/lib/proposals/figures";
import { dayWords } from "@/lib/format";
import { type PlanKey, usdExact } from "@/lib/proposals/offer";
import "./proposal-view.css";

// The proposal a prospect reads (spec §4–§7; PG14 and PG18: mock B): the public page at /p/<token>, and the editor's preview and sent
// versions. Server-safe: no hooks, no theme variants and no ui/button, so it reads the same inside the always-light wrapper under any
// theme (F26). It never receives the link token. It renders what the snapshot holds and computes no figure: each number shows beside its
// label in words, with any formula it carries, and a citation links to the Sources list and back.

// "2026-10-09" → "Oct 9, 2026"; anything else prints as stored.
const day = (date: string): string => {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  return Number.isNaN(ms) ? date : dayWords(date);
};
// Links come from the stored snapshot: only an https link becomes one.
const https = (url: string | null): string | null => (url !== null && /^https:\/\/\S+$/i.test(url) ? url : null);

const LEGEND = [
  ["Your figure", "a number you gave us."],
  ["Source N", "a published figure, listed under Sources."],
  ["Assumption", "a number we chose; replace it with yours."],
  ["Computed", "arithmetic on the numbers shown, with its formula."],
] as const;
// Audit Task 14: a proposal with "What we found" also explains its label.
const SEEN = ["Seen", "something we observed on your site, in a test or on a public listing."] as const;

const LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
type Level = (typeof LEVELS)[number];

// Decorative icons (lucide shapes); the words beside them carry the meaning.
const icon = (shape: ReactNode) => (
  <svg className="pv-icon" viewBox="0 0 24 24" aria-hidden="true">
    {shape}
  </svg>
);
const LIVE_ICON = icon(<><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></>);
const SOON_ICON = icon(<circle cx="12" cy="12" r="10" strokeDasharray="4 3" />);
const CLOCK_ICON = icon(<><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>);
const CALENDAR_ICON = icon(<><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>);

// PG17b: the date counts from the send day, so it says so. A snapshot frozen before PG17 has no day count and keeps "Live by" (PG15).
const liveText = (o: PlanOption, sent: string): string =>
  typeof o.live_within_days === "number"
    ? `Live within ${o.live_within_days} ${o.live_within_days === 1 ? "day" : "days"} of signing (by ${day(o.live_by)} if signed on ${day(sent)})`
    : `Live by ${day(o.live_by)}`;

// The Recommended badge (PG18, PG20): with no plan marked, Option A; a marked plan, on its option; a marked plan this proposal does not
// show, no badge. Never a guess from the prices.
export const recommendedOption = (recommended: PlanKey | undefined, a: PlanKey, b: PlanKey): "a" | "b" | null =>
  recommended === undefined || recommended === a ? "a" : recommended === b ? "b" : null;

// One plan as an option card (PG1, PG17, PG18): the proposal's "Your options" section, and the preview beside each plan on Plans and prices.
// `sent` is the send day, `heading` the level of the card's title.
export function OptionCard({
  option: o,
  discountBp,
  recommended,
  locations,
  sent,
  validUntil,
  heading: Sub,
}: {
  option: PlanOption;
  discountBp: number;
  recommended: boolean;
  locations: number;
  sent: string;
  validUntil: string;
  heading: Level;
}) {
  const p = o.prices;
  const many = locations > 1;
  return (
    <div className={recommended ? "pv-plan pv-rec" : "pv-plan"}>
      <Sub className="pv-planH">{`${o.label}: ${o.name}`}</Sub>
      {recommended && <p className="pv-badge">Recommended</p>}
      {/* The agency's own price: it carries no label (F22a). */}
      <p className="pv-price">
        <span className="pv-amt">{usd(p.monthly_per_location)}</span> <span className="pv-per">per location, per month</span>
      </p>
      <ul className="pv-when">
        <li>
          {CLOCK_ICON}
          <span>
            {liveText(o, sent)}
            {o.live_by_note && <span className="pv-small">{o.live_by_note}</span>}
          </span>
        </li>
        <li>
          {CALENDAR_ICON}
          <span>{`Price valid if signing by ${day(validUntil)}`}</span>
        </li>
      </ul>
      <table className="pv-lines">
        <caption className="pv-srOnly">{`${o.label}: ${o.name}, per location, per month`}</caption>
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col" className="pv-right">Per location, per month</th>
          </tr>
        </thead>
        {o.groups.map((g, i) => (
          <tbody key={i}>
            <tr className="pv-grp">
              <th scope="rowgroup">{g.title}</th>
              <td className="pv-right">
                <strong>{usdExact(g.subtotal_cents)}</strong>
              </td>
            </tr>
            {g.lines.map((l, j) => (
              <tr key={j} className="pv-line">
                <th scope="row">
                  {l.title}
                  <span className="pv-small">{l.what}</span>
                  <span className="pv-small">{l.why}</span>
                </th>
                <td className="pv-right">{l.monthly_cents === 0 ? "Included" : usdExact(l.monthly_cents)}</td>
              </tr>
            ))}
          </tbody>
        ))}
        <tfoot>
          <tr>
            <th scope="row">Total per location, per month</th>
            <td className="pv-right">
              <strong>{usdExact(p.monthly_per_location)}</strong>
            </td>
          </tr>
          <tr>
            <th scope="row">Per location for 12 months</th>
            <td className="pv-right">
              <strong>{usdExact(p.twelve_months_per_location)}</strong>
            </td>
          </tr>
        </tfoot>
      </table>
      <ul className="pv-extra">
        <li>{`Setup per location: ${usdExact(p.setup_per_location)}`}</li>
        {many && <li>{`Monthly for all ${locations} locations: ${usdExact(p.monthly_all)}`}</li>}
        {many && <li>{`Setup for all ${locations} locations: ${usdExact(p.setup_all)}`}</li>}
        <li>{`Annual prepay per location: ${usdExact(p.annual_per_location)}${discountBp > 0 ? ` (${pct(discountBp / 10_000)} off 12 months)` : ""}`}</li>
        {many && <li>{`Annual prepay for all ${locations} locations: ${usdExact(p.annual_all)}`}</li>}
        {o.usage && <li>{`Usage: ${o.usage}`}</li>}
        {o.term && <li>{`Term: ${o.term}`}</li>}
      </ul>
    </div>
  );
}

// The paper, for the public page only (PG19: privacy over page numbers): Letter with no page margin anywhere, so no browser has room to
// print its own header or footer (they would show the URL, and so the token). The page's own margins are the print padding of
// .pv-paper, cloned onto every page, and the running footer is .pv-runFoot, fixed to the bottom of every page and hidden under the cover.
export const PROPOSAL_PRINT_CSS = [
  "@page { size: letter; margin: 0 }",
  "@media print { html { font-size: 12.5px; } body { display: block; } body, [data-proposal] { background: #fff; } }",
].join("\n");

// `embedded`: the view sits inside another page (the editor's preview, a sent version), so every id, in-page link and label reference starts
// with it, the cover is a compact header, and the title is a heading of `titleLevel` (2 by default; 3 under the page's own h2), with every
// heading below it following. The public page leaves both out, so its title is the page's one h1.
export function ProposalView({
  content: c,
  validUntil,
  actions,
  whatIf,
  embedded,
  titleLevel = 2,
}: {
  content: ProposalContent;
  validUntil: string;
  actions?: ReactNode;
  whatIf?: ReactNode;
  embedded?: string;
  titleLevel?: 2 | 3;
}) {
  const proposal = c.mode === "proposal";
  const at = embedded ?? "";
  const top = embedded === undefined ? 0 : titleLevel - 1;
  const [Title, Heading, Sub, SubSub] = [LEVELS[top]!, LEVELS[top + 1]!, LEVELS[top + 2]!, LEVELS[top + 3]!];

  // Everything below is built by plain calls in document order, so the first citation of each source is the one that carries
  // id="cite-n" (the target of its "Back to the text" link). Child components would render later and break that order.
  const cited = new Set<number>();
  const cite = (n: number) => {
    const first = !cited.has(n);
    cited.add(n);
    return (
      <a href={`#${at}source-${n}`} id={first ? `${at}cite-${n}` : undefined} className="pv-cite">
        {`Source ${n}`}
      </a>
    );
  };
  // PG5: an assumption is never cited, even if a source number reached it.
  const label = (l: Labelled) =>
    l.kind === "sourced" && l.source !== undefined ? (
      cite(l.source)
    ) : (
      <>
        <span className="pv-lb">{labelWord(l)}</span>
        {l.source !== undefined && l.kind !== "assumption" && <> {cite(l.source)}</>}
      </>
    );
  const formula = (text: string | undefined) => text && <span className="pv-fx">{text}</span>;
  const formulas = ({ conservative: lo, base: hi }: Range) =>
    lo.formula === hi.formula ? formula(hi.formula) : (
      <>
        {formula(lo.formula && `Conservative: ${lo.formula}`)}
        {formula(hi.formula && `Base: ${hi.formula}`)}
      </>
    );
  // One number: its value, its label in words, and its formula.
  const figure = (l: Labelled) => (
    <>
      <span className="pv-num">{showValue(l)}</span> {label(l)}
      {formula(l.formula)}
    </>
  );
  // "$1,496 to $7,182" (one value when both cases agree) with one label, or each case with its own when they differ; then the formulas.
  const range = (r: Range, suffix = "") => {
    const { conservative: lo, base: hi } = r;
    const text = lo.value === hi.value ? showValue(hi) : `${showValue(lo)} to ${showValue(hi)}`;
    const sameLabel = labelWord(lo) === labelWord(hi) && lo.source === hi.source;
    return (
      <>
        {sameLabel ? (
          <>
            <span className="pv-num">{text + suffix}</span> {label(hi)}
          </>
        ) : (
          <>
            <span className="pv-num">{showValue(lo)}</span> {label(lo)} to <span className="pv-num">{showValue(hi)}</span> {label(hi)}
            {suffix}
          </>
        )}
        {formulas(r)}
      </>
    );
  };
  const row = (term: string, value: ReactNode) => (
    <div key={term}>
      <dt>{term}</dt>
      <dd>{value}</dd>
    </div>
  );

  // The range bar, Conservative to Base: drawn only for a real range (0 ≤ conservative < base). The base sits at 88% of the track and
  // the conservative case in proportion; the words under the bar name both ends and their figures. Near the left edge the conservative
  // label starts at its dot; further in, it ends there.
  const bar = ({ conservative: lo, base: hi }: Range) => {
    if (!(lo.value >= 0 && hi.value > lo.value)) return null;
    const pos = Math.round((lo.value / hi.value) * 8800) / 100;
    return (
      <div className="pv-range" style={{ "--lo": `${pos}%` } as CSSProperties}>
        <div className="pv-track" aria-hidden="true">
          <span className="pv-fill" />
        </div>
        <p className="pv-ends">
          <span className={pos < 30 ? "pv-endLo pv-from" : "pv-endLo"}>
            Conservative <b>{showValue(lo)}</b>
          </span>{" "}
          <span className="pv-endHi">
            Base <b>{showValue(hi)}</b>
          </span>
        </p>
      </div>
    );
  };
  const notCounted = (text: string) => <p className="pv-big pv-word">{text}</p>;
  // A headline range at a glance: the two figures large, "(estimate)" and the label in words, the bar, and the formula.
  const glanceRange = (r: Range | null) => {
    if (r === null) return notCounted(NOT_COUNTED);
    const { conservative: lo, base: hi } = r;
    const sameLabel = labelWord(lo) === labelWord(hi) && lo.source === hi.source;
    return (
      <>
        <p className="pv-big">
          {lo.value === hi.value ? (
            <span className="pv-nw">{showValue(hi)}</span>
          ) : (
            <>
              <span className="pv-nw">{showValue(lo)}</span> <span className="pv-to">to</span> <span className="pv-nw">{showValue(hi)}</span>
            </>
          )}
        </p>
        <p className="pv-cellSub">
          (estimate){" "}
          {sameLabel ? label(hi) : (
            <>
              Conservative {label(lo)}, Base {label(hi)}
            </>
          )}
        </p>
        {bar(r)}
        {(lo.formula || hi.formula) && <div className="pv-cellNote">{formulas(r)}</div>}
      </>
    );
  };

  // A table that stacks into cards in a narrow view (pv-stack) spells out its table roles, which a browser drops once the table's display
  // changes, so a screen reader still reads rows, header cells and cells.
  // One money estimate: its range, what it equals in the pack's unit, and the figures it is built from.
  const estimate = (e: Estimate, Level: Level) => (
    <div key={e.key} className="pv-est">
      <Level className="pv-estH">{e.need}</Level>
      <div className="pv-estGrid">
        <dl className="pv-figs">
          {row(e.period === "one_time" ? "Estimate, one time" : "Estimate a month", range(e))}
          {e.units && row(`In ${e.units.label}s`, range(e.units))}
        </dl>
        {e.factors.length > 0 && (
          <table className="pv-stack" role="table">
            <caption>{`Figures behind: ${e.need}`}</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Figure</th>
                <th scope="col" role="columnheader">Conservative</th>
                <th scope="col" role="columnheader">Base</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {e.factors.map((f) => (
                <tr role="row" key={f.key}>
                  <th scope="row" role="rowheader">{f.label}</th>
                  <td role="cell" data-label="Conservative">{figure(f.conservative)}</td>
                  <td role="cell" data-label="Base">{figure(f.base)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );

  const { found, money, software, time, proof, options, guarantee } = c;
  // Sections are numbered in reading order; money is 02, which "What we do not promise" cites as section 2, or 03 after "What we found"
  // (Audit Task 14), which the snapshot's own words then cite.
  const order = [...(found ? ["found"] : []), "needs", "money", "software", "time", ...(proof ? ["proof"] : []), ...(proposal && options ? ["options"] : []), ...(proposal && guarantee ? ["guarantee"] : []), "next-steps", "sources"];
  const no = (key: string) => order.indexOf(key) + 1;
  const section = (key: string, title: string, body: ReactNode, className = "") => (
    <section aria-labelledby={`${at}${key}`} className={className ? `pv-wrap pv-sec ${className}` : "pv-wrap pv-sec"}>
      <Heading id={`${at}${key}`} className="pv-serif pv-secH">
        <span className="pv-secNum">{String(no(key)).padStart(2, "0")}</span> <span>{title}</span>
      </Heading>
      <div className="pv-secBody">{body}</div>
    </section>
  );

  const liveModules = new Set(c.modules.filter((m) => m.status === "live").map((m) => m.name));
  // At a glance, one line on why: the first need with a verified, cited why (PG5, PG16), in its own words, so its source is the first in
  // reading order; shown only when its module is live. A business why ("Your figure", FC22) is the prospect's own number with no source
  // to cite, so it never leads here; the glance skips to the next cited why.
  const firstWhy = c.needs.find((n) => n.why !== null && n.source !== null && n.why_business !== true);
  const lead = firstWhy && liveModules.has(firstWhy.module) ? firstWhy : undefined;
  const leadBy = lead && c.modules.find((m) => m.name === lead.module)?.roadmap;
  // The cover's lead line: the top of the counted monthly estimate, as the headline holds it, with its own label (never a new figure).
  const stake = c.headline.money && [c.headline.money.base, c.headline.money.conservative].reduce((x, y) => (y.value > x.value ? y : x));
  // With tools listed, $0 to stop paying is a fact, unless a replacement is planned: then it is not counted yet.
  const nothingToStop = software !== null && !software.rows.some((r) => r.status === "planned") ? "Nothing to stop paying for" : null;
  const sw = c.headline.software;
  // Planned estimates wait on modules that are not live; the note names them.
  const waiting = [...new Set(money.planned.map((e) => c.needs.find((n) => n.key === e.key)?.module).filter((m): m is string => m !== undefined))];
  // A function, not a value: it cites, so it runs where it renders (PG3: no cost row when the content has none).
  const timeBody = () =>
    time && (
      <dl className="pv-stmt">
        {row(time.label, range(time.estimate))}
        {time.cap && row("Your team's hours a month", figure(time.cap))}
        {row("Hours given back a month (estimate)", range(time.hours))}
        {time.cost && row("Time value a month (estimate)", range(time.cost))}
        {time.wage && row("Hourly wage", range(time.wage))}
      </dl>
    );
  const booking = c.next_steps.actions.find((a) => a.kind === "book_call");
  const reply = c.next_steps.actions.find((a) => a.kind === "reply");
  const replyTo = reply?.mailto.startsWith("mailto:") ? reply.mailto.slice(7).split("?")[0] : null;
  const contact = [booking && `Book a call: ${booking.url}`, replyTo && `Reply to: ${replyTo}`].filter(Boolean).join(" · ");
  // "Onboarding: live within 7 days…" leads with its name in bold.
  const steps = c.next_steps.text.map((t) => {
    const i = t.indexOf(": ");
    return (
      <li key={t}>
        {i > 0 ? (
          <>
            <strong>{t.slice(0, i + 1)}</strong> {t.slice(i + 2)}
          </>
        ) : (
          t
        )}
      </li>
    );
  });
  const rec = options && recommendedOption(options.recommended, options.a.key, options.b.key);

  return (
    <article className="pv-view">
      <header className={embedded === undefined ? "pv-cover" : "pv-cover pv-compact"}>
        <div className="pv-wrap pv-coverIn">
          <div className="pv-coverTop">
            <Image src="/brand/logo-stacked-white.png" alt="Trifecta" width={872} height={709} loading="eager" className="pv-logo" />
            {actions}
          </div>
          <div className="pv-coverMain">
            <Title className="pv-serif pv-title">{proposal ? `Proposal for ${c.prepared_for.business}` : `Business breakdown for ${c.prepared_for.business}`}</Title>
            {stake && stake.value > 0 && (
              <>
                <p className="pv-stake">
                  Up to <strong className="pv-nw">{`${showValue(stake)} a month`}</strong> at stake (estimate)
                </p>
                <p className="pv-stakeNote">
                  {label(stake)}
                  {stake.formula && `. ${stake.formula}`}
                </p>
              </>
            )}
          </div>
          <hr className="pv-rule" />
          <dl className="pv-meta">
            {row("Prepared for", `${c.prepared_for.person ? `${c.prepared_for.person}, ` : ""}${c.prepared_for.business}`)}
            {row("Prepared by", c.prepared_by)}
            {row("Date", day(c.date))}
            {row(`${proposal ? "Prices" : "Link"} valid until`, day(validUntil))}
            {row("Locations", String(c.locations))}
            {row("Proposal", `#${c.number}`)}
          </dl>
        </div>
      </header>

      <div className="pv-paper">
        <section aria-labelledby={`${at}glance`} className="pv-wrap pv-glance">
          <Heading id={`${at}glance`} className="pv-serif pv-glanceTitle">At a glance</Heading>
          {lead && (
            <p className="pv-why">
              {lead.why} {cite(lead.source!)}.{leadBy && ` Covered by ${leadBy}, live today.`}
            </p>
          )}
          <ul className="pv-band">
            <li className="pv-cell">
              <p className="pv-cellLabel">
                <a href={`#${at}money`} className="pv-block">Money at stake a month</a>
              </p>
              {glanceRange(c.headline.money)}
            </li>
            <li className="pv-cell">
              <p className="pv-cellLabel">
                <a href={`#${at}time`} className="pv-block">Hours given back a month</a>
              </p>
              {glanceRange(c.headline.hours)}
            </li>
            <li className="pv-cell">
              <p className="pv-cellLabel">
                <a href={`#${at}software`} className="pv-block">Software you stop paying for</a>
              </p>
              {sw ? (
                <>
                  <p className="pv-big">
                    <span className="pv-nw">{showValue(sw)}</span>
                  </p>
                  <p className="pv-cellSub">{label(sw)}</p>
                  {sw.formula && <div className="pv-cellNote">{formula(sw.formula)}</div>}
                </>
              ) : (
                <>
                  {notCounted(nothingToStop ?? NOT_COUNTED)}
                  {software === null && <p className="pv-cellNote pv-small">{NO_SOFTWARE}</p>}
                </>
              )}
            </li>
          </ul>
          <div className="pv-key">
            <Sub className="pv-serif pv-keyTitle">How to read the numbers</Sub>
            <dl>
              {[...LEGEND, ...(found ? [SEEN] : [])].map(([term, meaning]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{meaning}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {c.note && (
          <aside aria-label={`A note from ${c.prepared_by}`} className="pv-wrap">
            <p className="pv-note">{c.note}</p>
          </aside>
        )}

        {/* Audit Task 14: the reviewed audit's gaps, each with its label and its source. */}
        {found &&
          section(
            "found",
            FOUND_TITLE,
            <>
              {/* EN407: each item carries its own day (its source's), since a person's checks can come days after the start */}
              <p>What we observed when we checked your business.</p>
              <ul className="pv-found">
                {found.items.map((item, i) => {
                  const seen = c.sources[item.source - 1]?.date;
                  return (
                    <li key={i}>
                      {item.sentence} <span className="pv-lb">Seen</span> {seen ? `${day(seen)} ` : ""}{cite(item.source)}
                    </li>
                  );
                })}
              </ul>
            </>,
            "pv-first",
          )}

        {section(
          "needs",
          SECTION_TITLES.needs,
          <table className="pv-stack" role="table">
            <caption className="pv-srOnly">What each need is and why it matters</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">Need</th>
                <th scope="col" role="columnheader">Covered by</th>
                <th scope="col" role="columnheader">Status</th>
                <th scope="col" role="columnheader">Why</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {c.needs.map((n) => (
                <tr role="row" key={n.key}>
                  <th scope="row" role="rowheader">{n.need}</th>
                  <td role="cell" data-label="Covered by">{n.module}</td>
                  <td role="cell" data-label="Status">
                    <span className={`pv-status ${liveModules.has(n.module) ? "pv-live" : "pv-soon"}`}>
                      {liveModules.has(n.module) ? LIVE_ICON : SOON_ICON}
                      {n.status}
                    </span>
                  </td>
                  {/* PG16: a why from evidence that is not verified is never shown, even from a snapshot stored before the rule. FC22: the
                      prospect's own figure is shown, labelled as theirs. */}
                  <td role="cell" data-label="Why">
                    {n.why !== null && n.why_business === true ? (
                      <>
                        {n.why} <span className="pv-lb">Your figure</span>
                      </>
                    ) : n.why === null || n.source === null ? (
                      "No published figure yet"
                    ) : (
                      <>
                        {n.why} {cite(n.source)}
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>,
          found ? "" : "pv-first",
        )}

        {/* Reading order (and so source order): counted rows, one-time, total, gross profit, break-even, planned rows last. */}
        {section(
          "money",
          SECTION_TITLES.money,
          <>
            {money.counted.map((e) => estimate(e, Sub))}
            {money.one_time.map((e) => estimate(e, Sub))}
            {(money.total || money.gross_profit || money.break_even) && (
              <dl className="pv-sum">
                {money.total && row("Monthly total (estimate)", range(money.total))}
                {money.gross_profit && row("Gross profit a month at your margin (estimate)", range(money.gross_profit))}
                {money.break_even &&
                  row(
                    "Break-even",
                    <>
                      <p>{money.break_even.text}</p>
                      {figure(money.break_even.jobs)}
                    </>,
                  )}
              </dl>
            )}
            {money.planned.length > 0 && (
              <div className="pv-planned">
                <Sub className="pv-plannedH">{PLANNED_HEADING}</Sub>
                <p className="pv-plannedNote">
                  {waiting.length === 1
                    ? `These need a service that is not live yet: ${waiting[0]}. They are left out of every total above.`
                    : `These need services that are not live yet${waiting.length > 1 ? `: ${waiting.join("; ")}` : ""}. They are left out of every total above.`}
                </p>
                {money.planned.map((e) => estimate(e, SubSub))}
              </div>
            )}
            {money.counted.length + money.one_time.length + money.planned.length === 0 && <p>No money estimate is shown yet.</p>}
            {whatIf}
          </>,
        )}

        {section(
          "software",
          SECTION_TITLES.software,
          software === null ? (
            <p>{NO_SOFTWARE}</p>
          ) : (
            <>
              <table className="pv-stack" role="table">
                <caption>The software you pay for today</caption>
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">Tool</th>
                    <th scope="col" role="columnheader">Per month</th>
                    <th scope="col" role="columnheader">With us</th>
                    <th scope="col" role="columnheader">Saving a year</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {software.rows.map((r, i) => (
                    <tr role="row" key={i}>
                      <th scope="row" role="rowheader">
                        {r.tool}
                        {r.plan && <span className="pv-small">{r.plan}</span>}
                      </th>
                      <td role="cell" data-label="Per month">
                        {figure(r.cost)}
                        {r.price_label && <span className="pv-small">{r.price_label}</span>}
                      </td>
                      <td role="cell" data-label="With us">{r.status_text}</td>
                      <td role="cell" data-label="Saving a year">{r.saving_year ? figure(r.saving_year) : "None"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="pv-stmt">
                {row("You pay today, a month", figure(software.today))}
                {row("You can stop paying, a month", figure(software.stop))}
                {row("Stays, a month", figure(software.stays))}
                {software.after.map((a) =>
                  row(
                    `With ${a.option}, a month`,
                    <>
                      {figure(a.after)}
                      <span className="pv-small">{a.sentence}</span>
                    </>,
                  ),
                )}
              </dl>
            </>
          ),
        )}

        {section(
          "time",
          SECTION_TITLES.time,
          // AR-5 I1: left out because the audit's readiness part holds the owner's own hours (§10.3 cases 2 and 3), so it reads the glance
          // cell's words, as a plain paragraph (EN596); any other null time section still asks for the team's hours
          time === null ? (
            <p>{c.time_left_out ? NOT_COUNTED : NO_TIME}</p>
          ) : time.planned ? (
            <>
              <Sub className="pv-plannedH">{PLANNED_HEADING}</Sub>
              {timeBody()}
            </>
          ) : (
            timeBody()
          ),
        )}

        {proof &&
          section(
            "proof",
            PROOF_TITLE,
            <>
              {https(proof.demo_url) && (
                <p>
                  <a href={https(proof.demo_url)!} className="pv-block">Open the demo workspace</a>
                </p>
              )}
              {proof.test && (
                <>
                  <Sub className="pv-plannedH">{`Missed-call test on ${day(proof.test.date)}`}</Sub>
                  <dl className="pv-stmt">
                    {row("Calls placed", figure(proof.test.placed))}
                    {row("Answered", figure(proof.test.answered))}
                    {row("Not answered", figure(proof.test.unanswered))}
                  </dl>
                  {https(proof.test.recording_url) && (
                    <p>
                      <a href={https(proof.test.recording_url)!} className="pv-block">Listen to the recording</a>
                    </p>
                  )}
                </>
              )}
            </>,
          )}

        {proposal &&
          options &&
          section(
            "options",
            SECTION_TITLES.options,
            <div className="pv-plans">
              {(["a", "b"] as const).map((k) => (
                <OptionCard key={k} option={options[k]} discountBp={options.annual_discount_bp} recommended={rec === k} locations={c.locations} sent={c.date} validUntil={validUntil} heading={Sub} />
              ))}
            </div>,
            "pv-options",
          )}

        {proposal &&
          guarantee &&
          section(
            "guarantee",
            SECTION_TITLES.guarantee,
            <>
              {guarantee.metrics.length > 0 ? (
                <>
                  <ul className="pv-pledge">
                    {guarantee.metrics.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ul>
                  {guarantee.refund && <p className="pv-refund">{guarantee.refund}</p>}
                </>
              ) : (
                <p>{NO_GUARANTEE_YET}</p>
              )}
              <div className="pv-np">
                <Sub className="pv-npH">What we do not promise</Sub>
                <p>{guarantee.not_promised}</p>
              </div>
            </>,
          )}

        {section(
          "next-steps",
          SECTION_TITLES.next,
          <>
            <ol className="pv-steps">{steps}</ol>
            <div className="pv-actions pv-noPrint">
              {c.next_steps.actions.map((a, i) => {
                const href = a.kind === "reply" ? (a.mailto.startsWith("mailto:") ? a.mailto : null) : https(a.url); // a booking or the setup fee's Stripe page (Task 25)
                return (
                  href && (
                    <a key={a.kind} href={href} className={`pv-btn ${i === 0 ? "pv-primary" : "pv-outline"}`}>
                      {a.label}
                    </a>
                  )
                );
              })}
            </div>
            {contact && <p className="pv-contact pv-printOnly">{contact}</p>}
          </>,
        )}

        {/* Reserved for the Ask Claude panel (PG2d): it renders nothing and holds no content until the panel fills it. */}
        <section id={`${at}ask`} data-reserved="ask-claude" hidden />

        {section(
          "sources",
          SECTION_TITLES.sources,
          <>
            {c.sources.length === 0 && <p>No published figure is cited.</p>}
            <ol className="pv-sources">
              {c.sources.map((src, i) => {
                const n = i + 1;
                const url = https(src.url);
                return (
                  <li key={n} id={`${at}source-${n}`}>
                    <span>
                      {url ? <a href={url}>{src.name}</a> : src.name}
                      {[src.kind, src.date && day(src.date)].filter(Boolean).map((t) => `, ${t}`).join("")}
                      {cited.has(n) && (
                        <>
                          {" "}
                          <a href={`#${at}cite-${n}`} aria-label={`Back to the text where Source ${n} is cited`} className="pv-block pv-back pv-noPrint">
                            Back to the text
                          </a>
                        </>
                      )}
                      {url && <span className="pv-url">{url}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>,
        )}

        {/* The last printed page: the prospect ticks a plan, signs and sends it back. Never on screen. */}
        {proposal && options && (
          <section aria-labelledby={`${at}accept`} className="pv-wrap pv-accept pv-printOnly">
            <Heading id={`${at}accept`} className="pv-serif pv-acceptH">Accept</Heading>
            <p className="pv-acceptLead">{`Tick one plan, sign and date this page, and send it back to ${c.prepared_by}. Prices are those in section ${no("options")}, valid if signing by ${day(validUntil)}.`}</p>
            <Sub className="pv-acceptSub">Plan</Sub>
            <ul className="pv-choices">
              {[options.a, options.b].map((o) => (
                <li key={o.label} className="pv-choice">
                  <span className="pv-box" aria-hidden="true" />
                  <span>
                    <strong>{`${o.label}: ${o.name}`}</strong>
                    <span className="pv-small">{`${usdExact(o.prices.monthly_per_location)} per location, per month · Setup per location: ${usdExact(o.prices.setup_per_location)} · ${liveText(o, c.date)}`}</span>
                  </span>
                </li>
              ))}
            </ul>
            <Sub className="pv-acceptSub">{`Signed for ${c.prepared_for.business}`}</Sub>
            <div className="pv-sign">
              {["Signature", "Name and title", "Date"].map((caption) => (
                <div key={caption} className={caption === "Signature" ? "pv-full" : undefined}>
                  <div className="pv-ln" />
                  <p className="pv-small">{caption}</p>
                </div>
              ))}
            </div>
            <Sub className="pv-acceptSub">Next steps</Sub>
            <ol className="pv-steps pv-acceptSteps">{steps}</ol>
            {contact && <p className="pv-contact">{contact}</p>}
          </section>
        )}
      </div>
      {embedded === undefined && <p className="pv-runFoot">{`Trifecta${Number.isSafeInteger(c.number) && c.number > 0 ? ` · Proposal #${c.number}` : ""}`}</p>}
    </article>
  );
}
