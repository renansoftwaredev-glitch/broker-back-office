import Image from "next/image";
import type { ReactNode } from "react";
import { NO_GUARANTEE_YET, NO_SOFTWARE, NO_TIME, PLANNED_HEADING, PROOF_TITLE, SECTION_TITLES, type PlanOption, type ProposalContent } from "@/lib/proposals/build";
import { labelWord, pct, showValue, type Estimate, type Labelled, type Range } from "@/lib/proposals/figures";
import { usdExact } from "@/lib/proposals/offer";

// The proposal a prospect reads (spec §4–§7): the public page at /p/<token>, and later the editor's preview. Server-safe: no hooks, no
// theme variants and no ui/button, so it reads the same inside the always-light wrapper under any theme (F26). It never receives the link
// token. It renders what the snapshot holds and computes no figure: each number shows beside its label in words, with any formula it
// carries, and a citation links to the Sources list and back.

const dayFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// "2026-10-09" → "Oct 9, 2026"; anything else prints as stored.
const day = (date: string): string => {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
  return Number.isNaN(ms) ? date : dayFormat.format(ms);
};
// Links come from the stored snapshot: only an https link becomes one.
const https = (url: string | null): string | null => (url !== null && /^https:\/\/\S+$/i.test(url) ? url : null);

const LINK = "underline underline-offset-2 hover:no-underline";
// A link that stands on its own line: at least 24 px tall (WCAG 2.5.8).
const LINK_BLOCK = `inline-flex min-h-6 items-center ${LINK}`;
const BUTTON = "inline-flex min-h-9 items-center justify-center rounded-md px-4 text-sm font-medium shadow-xs";
const PRIMARY = `${BUTTON} bg-primary text-primary-foreground hover:bg-[oklch(0.31_0.05_262)]`;
const OUTLINE = `${BUTTON} border border-border bg-card hover:bg-accent`;
const H2 = "section-title";
const H3 = "mt-6 font-heading text-base font-semibold";
const SMALL = "text-[0.8125rem] text-muted-foreground";
const NOTE = `block ${SMALL}`;
const NUM = "font-medium tabular-nums";
const DL = "mt-3 grid gap-2";
// Below 640 px a table becomes stacked cards: every row a block, every cell a line led by its column name, so nothing scrolls sideways.
const TABLE = "mt-3 w-full border-collapse text-sm max-sm:block";
const CAPTION = "mb-2 text-left font-medium max-sm:block";
const HEAD = "max-sm:sr-only";
const BODY = "max-sm:block";
const ROW = "border-b border-border max-sm:block max-sm:py-2";
const COL = `py-2 pr-3 text-left align-bottom font-medium ${SMALL}`;
const CELL =
  "py-2 pr-3 text-left align-top font-normal max-sm:block max-sm:py-0.5 max-sm:pr-0 max-sm:before:block max-sm:before:text-xs max-sm:before:font-medium max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]";
const MONEY_CELL = `${CELL} tabular-nums sm:text-right`;

const LEGEND = [
  ["Your figure", "a number you gave us."],
  ["Source N", "a published figure, listed under Sources."],
  ["Assumption", "a number we chose; replace it with yours."],
  ["Computed", "arithmetic on the numbers shown, with its formula."],
] as const;

const LEVELS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;
type Level = (typeof LEVELS)[number];

// `embedded`: the view sits inside another page (the editor's preview, a sent version), so every id, in-page link and label reference starts
// with it, and the title is a heading of `titleLevel` (2 by default; 3 under the page's own h2), with every heading below it following. The
// public page leaves both out, so its title is the page's one h1.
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
      <a href={`#${at}source-${n}`} id={first ? `${at}cite-${n}` : undefined} className={`${LINK} ${SMALL}`}>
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
        <span className={SMALL}>{labelWord(l)}</span>
        {l.source !== undefined && l.kind !== "assumption" && <> {cite(l.source)}</>}
      </>
    );
  const formula = (text: string | undefined) => text && <span className={NOTE}>{text}</span>;
  // One number: its value, its label in words, and its formula.
  const figure = (l: Labelled) => (
    <>
      <span className={NUM}>{showValue(l)}</span> {label(l)}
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
            <span className={NUM}>{text + suffix}</span> {label(hi)}
          </>
        ) : (
          <>
            <span className={NUM}>{showValue(lo)}</span> {label(lo)} to <span className={NUM}>{showValue(hi)}</span> {label(hi)}
            {suffix}
          </>
        )}
        {lo.formula === hi.formula ? formula(hi.formula) : (
          <>
            {formula(lo.formula && `Conservative: ${lo.formula}`)}
            {formula(hi.formula && `Base: ${hi.formula}`)}
          </>
        )}
      </>
    );
  };
  const row = (term: string, value: ReactNode) => (
    <div key={term}>
      <dt className="font-medium">{term}</dt>
      <dd>{value}</dd>
    </div>
  );

  // One money estimate: its range, what it equals in the pack's unit, and the figures it is built from.
  const estimate = (e: Estimate, Level: Level) => (
    <div key={e.key}>
      <Level className={H3}>{e.need}</Level>
      <dl className={DL}>
        {row(e.period === "one_time" ? "Estimate, one time" : "Estimate a month", range(e))}
        {e.units && row(`In ${e.units.label}s`, range(e.units))}
      </dl>
      {e.factors.length > 0 && (
        <table className={TABLE}>
          <caption className={CAPTION}>{`Figures behind: ${e.need}`}</caption>
          <thead className={HEAD}>
            <tr>
              <th scope="col" className={COL}>Figure</th>
              <th scope="col" className={COL}>Conservative</th>
              <th scope="col" className={COL}>Base</th>
            </tr>
          </thead>
          <tbody className={BODY}>
            {e.factors.map((f) => (
              <tr key={f.key} className={ROW}>
                <th scope="row" data-label="Figure" className={CELL}>{f.label}</th>
                <td data-label="Conservative" className={CELL}>{figure(f.conservative)}</td>
                <td data-label="Base" className={CELL}>{figure(f.base)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  const option = (o: PlanOption, discountBp: number) => {
    const p = o.prices;
    const many = c.locations > 1;
    return (
      <div key={o.key}>
        <Sub className={H3}>{`${o.label}: ${o.name}`}</Sub>
        {/* PG17b: the date counts from the send day, so it says so. A snapshot frozen before PG17 has no day count and keeps "Live by". */}
        <p className="mt-1">
          {typeof o.live_within_days === "number"
            ? `Live within ${o.live_within_days} ${o.live_within_days === 1 ? "day" : "days"} of signing (by ${day(o.live_by)} if signed on ${day(c.date)})`
            : `Live by ${day(o.live_by)}`}
        </p>
        {o.live_by_note && <p className={SMALL}>{o.live_by_note}</p>}
        <p>{`Price valid if signing by ${day(validUntil)}`}</p>
        <table className={TABLE}>
          <caption className={CAPTION}>{`${o.label}: ${o.name}, per location, per month`}</caption>
          <thead className={HEAD}>
            <tr>
              <th scope="col" className={COL}>Item</th>
              <th scope="col" className={`${COL} sm:text-right`}>Per location, per month</th>
            </tr>
          </thead>
          {o.groups.map((g, i) => (
            <tbody key={i} className={BODY}>
              <tr className={ROW}>
                <th scope="rowgroup" data-label="Item" className={`${CELL} font-semibold`}>{g.title}</th>
                <td data-label="Per location, per month" className={MONEY_CELL}>
                  <strong>{usdExact(g.subtotal_cents)}</strong>
                </td>
              </tr>
              {g.lines.map((l, j) => (
                <tr key={j} className={ROW}>
                  <th scope="row" data-label="Item" className={`${CELL} sm:pl-4`}>
                    {l.title}
                    <span className={NOTE}>{l.what}</span>
                    <span className={NOTE}>{l.why}</span>
                  </th>
                  <td data-label="Per location, per month" className={MONEY_CELL}>{l.monthly_cents === 0 ? "Included" : usdExact(l.monthly_cents)}</td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot className={BODY}>
            <tr className={ROW}>
              <th scope="row" data-label="Item" className={`${CELL} font-semibold`}>Total per location, per month</th>
              <td data-label="Per location, per month" className={MONEY_CELL}>
                <strong>{usdExact(p.monthly_per_location)}</strong>
              </td>
            </tr>
            <tr className={ROW}>
              <th scope="row" data-label="Item" className={`${CELL} font-semibold`}>Per location for 12 months</th>
              <td data-label="Per location, per month" className={MONEY_CELL}>
                <strong>{usdExact(p.twelve_months_per_location)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
        <ul className="mt-3 grid gap-1">
          <li>{`Setup per location: ${usdExact(p.setup_per_location)}`}</li>
          {many && <li>{`Monthly for all ${c.locations} locations: ${usdExact(p.monthly_all)}`}</li>}
          {many && <li>{`Setup for all ${c.locations} locations: ${usdExact(p.setup_all)}`}</li>}
          <li>{`Annual prepay per location: ${usdExact(p.annual_per_location)}${discountBp > 0 ? ` (${pct(discountBp / 10_000)} off 12 months)` : ""}`}</li>
          {many && <li>{`Annual prepay for all ${c.locations} locations: ${usdExact(p.annual_all)}`}</li>}
          {o.usage && <li>{`Usage: ${o.usage}`}</li>}
          {o.term && <li>{`Term: ${o.term}`}</li>}
        </ul>
      </div>
    );
  };

  const { money, software, time, proof, options, guarantee } = c;
  // With tools listed, $0 to stop paying is a fact, unless a replacement is planned: then it is not counted yet.
  const nothingToStop = software !== null && !software.rows.some((r) => r.status === "planned") ? "Nothing to stop paying for" : null;
  const headline: [string, string, ReactNode][] = [
    ["money", "Money at stake a month", c.headline.money && range(c.headline.money, " (estimate)")],
    ["time", "Hours given back a month", c.headline.hours && range(c.headline.hours, " (estimate)")],
    ["software", "Software you stop paying for", c.headline.software ? figure(c.headline.software) : nothingToStop],
  ];
  // A function, not a value: it cites, so it runs where it renders (PG3: no cost row when the content has none).
  const timeBody = () =>
    time && (
      <dl className={DL}>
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

  return (
    <article className="mx-auto w-full max-w-[72ch] px-4 py-8 sm:px-6 print:max-w-none print:box-decoration-clone print:p-[0.6in]">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Image src="/brand/logo-horizontal-dark.png" alt="Trifecta" width={1153} height={288} loading="eager" className="h-8 w-auto" />
          {actions}
        </div>
        <Title className="page-title mt-8">{proposal ? `Proposal for ${c.prepared_for.business}` : `Business breakdown for ${c.prepared_for.business}`}</Title>
        <div className="meta mt-2">
          <p>{`Prepared for ${c.prepared_for.person ? `${c.prepared_for.person}, ` : ""}${c.prepared_for.business}`}</p>
          <p>{`Prepared by ${c.prepared_by}`}</p>
          <p>{day(c.date)}</p>
          <p>{`${proposal ? "Prices" : "Link"} valid until ${day(validUntil)}`}</p>
          <p>{`Locations: ${c.locations}`}</p>
        </div>
        <div className="mt-6 text-sm">
          <p className="font-medium">How to read the numbers</p>
          <dl className="mt-1 grid gap-1">
            {LEGEND.map(([term, meaning]) => (
              <div key={term}>
                <dt className="inline font-medium">{`${term}:`}</dt> <dd className="inline">{meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
        <ul className="mt-6 grid gap-3">
          {headline.map(([id, title, value]) => (
            <li key={id} className="rounded-lg border border-border bg-card p-4">
              <a href={`#${at}${id}`} className={`${LINK_BLOCK} font-medium`}>{title}</a>
              <p className="mt-1">{value ?? "Not counted yet"}</p>
            </li>
          ))}
        </ul>
      </header>

      {c.note && (
        <aside aria-label={`A note from ${c.prepared_by}`} className="mt-8 rounded-lg border border-border bg-card p-4 whitespace-pre-line">
          {c.note}
        </aside>
      )}

      <section aria-labelledby={`${at}needs`} className="mt-10">
        <Heading id={`${at}needs`} className={H2}>{SECTION_TITLES.needs}</Heading>
        <table className={TABLE}>
          <caption className={CAPTION}>What each need is and why it matters</caption>
          <thead className={HEAD}>
            <tr>
              <th scope="col" className={COL}>Need</th>
              <th scope="col" className={COL}>Covered by</th>
              <th scope="col" className={COL}>Status</th>
              <th scope="col" className={COL}>Why</th>
            </tr>
          </thead>
          <tbody className={BODY}>
            {c.needs.map((n) => (
              <tr key={n.key} className={ROW}>
                <th scope="row" data-label="Need" className={`${CELL} font-medium`}>{n.need}</th>
                <td data-label="Covered by" className={CELL}>{n.module}</td>
                <td data-label="Status" className={CELL}>{n.status}</td>
                {/* PG16: a why from evidence that is not verified is never shown, even from a snapshot stored before the rule. FC22: the
                    prospect's own figure is shown, labelled as theirs. */}
                <td data-label="Why" className={CELL}>
                  {n.why !== null && n.why_business === true ? (
                    <>
                      {n.why} <span className={SMALL}>Your figure</span>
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
        </table>
      </section>

      {/* Reading order (and so source order): counted rows, one-time, total, gross profit, break-even, planned rows last. */}
      <section aria-labelledby={`${at}money`} className="mt-10">
        <Heading id={`${at}money`} className={H2}>{SECTION_TITLES.money}</Heading>
        {money.counted.map((e) => estimate(e, Sub))}
        {money.one_time.map((e) => estimate(e, Sub))}
        {(money.total || money.gross_profit) && (
          <dl className={`${DL} mt-6`}>
            {money.total && row("Monthly total (estimate)", range(money.total))}
            {money.gross_profit && row("Gross profit a month at your margin (estimate)", range(money.gross_profit))}
          </dl>
        )}
        {money.break_even && (
          <div className="mt-4">
            <p>{money.break_even.text}</p>
            <p>
              <span className="font-medium">Break-even:</span> {figure(money.break_even.jobs)}
            </p>
          </div>
        )}
        {money.planned.length > 0 && (
          <>
            <Sub className={H3}>{PLANNED_HEADING}</Sub>
            {money.planned.map((e) => estimate(e, SubSub))}
          </>
        )}
        {money.counted.length + money.one_time.length + money.planned.length === 0 && <p className="mt-3">No money estimate is shown yet.</p>}
        {whatIf}
      </section>

      <section aria-labelledby={`${at}software`} className="mt-10">
        <Heading id={`${at}software`} className={H2}>{SECTION_TITLES.software}</Heading>
        {software === null ? (
          <p className="mt-3">{NO_SOFTWARE}</p>
        ) : (
          <>
            <table className={TABLE}>
              <caption className={CAPTION}>The software you pay for today</caption>
              <thead className={HEAD}>
                <tr>
                  <th scope="col" className={COL}>Tool</th>
                  <th scope="col" className={COL}>Per month</th>
                  <th scope="col" className={COL}>With us</th>
                  <th scope="col" className={COL}>Saving a year</th>
                </tr>
              </thead>
              <tbody className={BODY}>
                {software.rows.map((r, i) => (
                  <tr key={i} className={ROW}>
                    <th scope="row" data-label="Tool" className={`${CELL} font-medium`}>
                      {r.tool}
                      {r.plan && <span className={NOTE}>{r.plan}</span>}
                    </th>
                    <td data-label="Per month" className={CELL}>
                      {figure(r.cost)}
                      {r.price_label && <span className={NOTE}>{r.price_label}</span>}
                    </td>
                    <td data-label="With us" className={CELL}>{r.status_text}</td>
                    <td data-label="Saving a year" className={CELL}>{r.saving_year ? figure(r.saving_year) : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className={`${DL} mt-4`}>
              {row("You pay today, a month", figure(software.today))}
              {row("You can stop paying, a month", figure(software.stop))}
              {row("Stays, a month", figure(software.stays))}
              {software.after.map((a) =>
                row(
                  `With ${a.option}, a month`,
                  <>
                    {figure(a.after)}
                    <span className="block">{a.sentence}</span>
                  </>,
                ),
              )}
            </dl>
          </>
        )}
      </section>

      <section aria-labelledby={`${at}time`} className="mt-10">
        <Heading id={`${at}time`} className={H2}>{SECTION_TITLES.time}</Heading>
        {time === null ? (
          <p className="mt-3">{NO_TIME}</p>
        ) : time.planned ? (
          <>
            <Sub className={H3}>{PLANNED_HEADING}</Sub>
            {timeBody()}
          </>
        ) : (
          timeBody()
        )}
      </section>

      {proof && (
        <section aria-labelledby={`${at}proof`} className="mt-10">
          <Heading id={`${at}proof`} className={H2}>{PROOF_TITLE}</Heading>
          {https(proof.demo_url) && (
            <p className="mt-3">
              <a href={https(proof.demo_url)!} className={LINK_BLOCK}>Open the demo workspace</a>
            </p>
          )}
          {proof.test && (
            <>
              <Sub className={H3}>{`Missed-call test on ${day(proof.test.date)}`}</Sub>
              <dl className={DL}>
                {row("Calls placed", figure(proof.test.placed))}
                {row("Answered", figure(proof.test.answered))}
                {row("Not answered", figure(proof.test.unanswered))}
              </dl>
              {https(proof.test.recording_url) && (
                <p className="mt-3">
                  <a href={https(proof.test.recording_url)!} className={LINK_BLOCK}>Listen to the recording</a>
                </p>
              )}
            </>
          )}
        </section>
      )}

      {proposal && options && (
        <section aria-labelledby={`${at}options`} className="mt-10">
          <Heading id={`${at}options`} className={H2}>{SECTION_TITLES.options}</Heading>
          {option(options.a, options.annual_discount_bp)}
          {option(options.b, options.annual_discount_bp)}
        </section>
      )}

      {proposal && guarantee && (
        <section aria-labelledby={`${at}guarantee`} className="mt-10">
          <Heading id={`${at}guarantee`} className={H2}>{SECTION_TITLES.guarantee}</Heading>
          {guarantee.metrics.length > 0 ? (
            <>
              <ul className="mt-3 list-disc pl-5">
                {guarantee.metrics.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
              {guarantee.refund && <p className="mt-3">{guarantee.refund}</p>}
            </>
          ) : (
            <p className="mt-3">{NO_GUARANTEE_YET}</p>
          )}
          <Sub className={H3}>What we do not promise</Sub>
          <p className="mt-1">{guarantee.not_promised}</p>
        </section>
      )}

      <section aria-labelledby={`${at}next-steps`} className="mt-10">
        <Heading id={`${at}next-steps`} className={H2}>{SECTION_TITLES.next}</Heading>
        <ul className="mt-3 grid gap-1">
          {c.next_steps.text.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-3 print:hidden">
          {c.next_steps.actions.map((a, i) => {
            const href = a.kind === "book_call" ? https(a.url) : a.mailto.startsWith("mailto:") ? a.mailto : null;
            return href && <a key={a.kind} href={href} className={i === 0 ? PRIMARY : OUTLINE}>{a.label}</a>;
          })}
        </div>
        <p className="hidden print:block mt-3">{[booking && `Book a call: ${booking.url}`, replyTo && `Reply to: ${replyTo}`].filter(Boolean).join(" · ")}</p>
      </section>

      {/* Reserved for the Ask Claude panel (PG2d): it renders nothing and holds no content until the panel fills it. */}
      <section id={`${at}ask`} data-reserved="ask-claude" hidden />

      <section aria-labelledby={`${at}sources`} className="mt-10">
        <Heading id={`${at}sources`} className={H2}>{SECTION_TITLES.sources}</Heading>
        {c.sources.length === 0 && <p className="mt-3">No published figure is cited.</p>}
        <ol className="mt-3 grid list-decimal gap-2 pl-5 text-sm [overflow-wrap:anywhere]">
          {c.sources.map((s, i) => {
            const n = i + 1;
            const url = https(s.url);
            return (
              <li key={n} id={`${at}source-${n}`}>
                {url ? <a href={url} className={LINK}>{s.name}</a> : s.name}
                {url && (
                  <>
                    {" "}
                    <span className="hidden print:inline">{url}</span>
                  </>
                )}
                {[s.kind, s.date && day(s.date)].filter(Boolean).map((t) => `, ${t}`).join("")}
                {cited.has(n) && (
                  <>
                    {" "}
                    <a href={`#${at}cite-${n}`} aria-label={`Back to the text where Source ${n} is cited`} className={`${LINK_BLOCK} print:hidden`}>
                      Back to the text
                    </a>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </article>
  );
}
