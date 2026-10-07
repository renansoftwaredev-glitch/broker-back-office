# ROI calculator for Starter

Use this on the discovery call and in the proposal. The method comes from the "business needs breakdown" in the [Industry packs report](../../../reports/Industry%20packs%20for%20universal%20CRM.md): collect fixed inputs, value them with a formula, show a **conservative and base range against the fee**, and replace benchmarks with the client's own numbers as soon as you have them. Most leak statistics come from vendors who sell the fix, so the conservative case uses the bottom of each range.

**Always say it out loud and write it on the page: "This is an estimate from your numbers, not a promise."** (Why: the FTC's Air AI case; see [README.md](README.md).)

## 1. Inputs to ask for

| Symbol | Input | Question to ask the owner | Better source | Benchmark if unknown |
|---|---|---|---|---|
| C | Inbound calls per month | "Roughly how many calls a month? Busy month vs slow month?" | Phone system or carrier call log | None. Must come from the client. [assumption] in examples: 500 (5-truck HVAC), 300 (3-truck plumber) |
| m | Share of calls not reaching a person | "Who answers when you're on a job? At lunch? After 5?" | Call log (missed + voicemail ÷ total); our missed-call audit as a spot-check | Conservative **14%** (CallRail, Jan 2025, via [_shared.md](../../research/industries/job-estimate/_shared.md)). Base **48%** home services ([Invoca](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)); plumbing base **26%** (74% answered, [Stealth Agents reading of Invoca](https://stealthagents.com/research/home-services-missed-call-revenue-statistics-2026), secondary) |
| n | Share of calls that are new-business opportunities | "Of your calls, how many are new jobs vs existing customers, vendors, spam?" | Call log sample of 50 calls | **38%** ([Invoca](https://invoca.com/reports/the-invoca-home-services-lead-conversion-benchmarks-report-2026)) |
| 1 − r | Share of unanswered callers lost (would not call back) | "When you call back a missed number, how often did they already book someone?" | Owner estimate | **51%** stop after one provider (Invoca consumer survey). The report supports a 0.5–0.85 range |
| b | Share of answered leads that book | "When someone picks up, how many new callers end up booked?" | FSM: booked jobs ÷ new-customer calls | **45%** convert on the call when answered (Invoca, human-answered). Assuming the AI matches it is an [assumption] |
| V | Value of a booked first job | "Average ticket on a repair or service call?" | FSM average invoice for first visits | Service call **$100–$250**; repair **~$350**; replacement **~$7,500** ([HomeAdvisor via Search Sherpa](https://thesearchsherpa.com/hvac-seo-cost/), agency). No plumbing ticket was sourced; HVAC figures used as a proxy |
| g | Owner's gross margin on a job | "After parts and tech pay, what do you keep on a typical repair, roughly?" | P&L | No source. **50% [assumption]** in examples |
| L | Web-form and online leads per month | "How many website forms or online requests a month? How fast does someone reply?" | Form notifications, Angi/LSA dashboard | None. [assumption] in examples |
| c_now → c_new | Web-lead booking rate today → with a reply in 60 seconds | "Of those, how many book today?" | Form leads vs booked jobs | **No trade-specific source.** Use +5 points [assumption]. Do not quote the 2011 HBR "7x" figure (the report says it could not be verified) |
| F | Our monthly fee | — | Proposal | $497 per location |

Also record (not in the math, but needed for the proposal): number of locations, states served (recording rules), field-service software, phone system/carrier, on-call setup, current answering service cost if any.

## 2. Formulas (from the report)

**Recovered missed-call revenue per month** (report formula 1):

`R_calls = C × m × n × (1 − r) × b × V`

**Web-lead response lift per month** (report formula 3):

`R_web = L × (c_new − c_now) × V`

**Gross profit, not revenue** (the report: "each needs gross or contribution margin applied before it is called profit"):

`GP = (R_calls + R_web) × g`

**Return on the fee:** `GP ÷ F`

**Break-even** (jobs needed per month to cover the fee):

- On revenue: `F ÷ V`
- On gross profit: `F ÷ (V × g)`

**What we do not count in Starter** (keep it conservative): staff hours saved, unsold-estimate follow-up, membership renewals, reviews. Those belong to Growth. If the shop pays an answering service today, add its monthly cost as a direct saving only if the owner will cancel it.

## 3. Worked example: 5-truck HVAC

All inputs labeled. Revenue rounded to the dollar [computed].

| Input | Conservative | Base | Label |
|---|---|---|---|
| C calls/month | 500 | 500 | [assumption] |
| m missed | 14% | 48% | CallRail via _shared.md / Invoca |
| n leads | 38% | 38% | Invoca |
| 1 − r lost if unanswered | 51% | 51% | Invoca survey |
| b booked when answered | 45% | 45% | Invoca; AI equal to human is an [assumption] |
| V job value | $250 | $350 | HomeAdvisor via Search Sherpa |
| L web leads/month | not counted | 30 | [assumption] |
| c_new − c_now | not counted | +5 points | [assumption] |
| g gross margin | 50% | 50% | [assumption] |

| Result [computed] | Conservative | Base |
|---|---|---|
| Recovered jobs from calls | 500 × 0.14 × 0.38 × 0.51 × 0.45 = **6.1** | 500 × 0.48 × 0.38 × 0.51 × 0.45 = **20.9** |
| R_calls | **$1,526** | **$7,326** |
| R_web | — | 30 × 0.05 × $350 = **$525** |
| Total recovered revenue | **$1,526** | **$7,851** |
| Gross profit at 50% | **$763** | **$3,926** |
| Fee | $497 | $497 |
| Gross profit ÷ fee | **1.5x** | **7.9x** |

Read it to the owner as: "On the cautious numbers, the AI pays for itself about one and a half times over in profit. On industry-average numbers, about eight times. Your call log decides which one is true for you."

## 4. Worked example: 3-truck plumber

| Input | Conservative | Base | Label |
|---|---|---|---|
| C calls/month | 300 | 300 | [assumption] |
| m missed | 14% | 26% | CallRail / Invoca plumbing reading (secondary) |
| n, 1 − r, b | 38%, 51%, 45% | same | Invoca |
| V job value | $250 | $350 | HVAC proxy (no plumbing ticket sourced) |
| L web leads/month | not counted | 20 | [assumption] |
| c_new − c_now | not counted | +5 points | [assumption] |
| g gross margin | 50% | 50% | [assumption] |

| Result [computed] | Conservative | Base |
|---|---|---|
| Recovered jobs from calls | **3.7** | **6.8** |
| R_calls | **$916** | **$2,381** |
| R_web | — | 20 × 0.05 × $350 = **$350** |
| Total recovered revenue | **$916** | **$2,731** |
| Gross profit at 50% | **$458** | **$1,366** |
| Gross profit ÷ fee | **0.9x** | **2.7x** |

**The plumber's conservative case does not cover the fee on profit.** That is the honest result: plumbers answer more calls than HVAC shops (74% vs ~34% in the secondary reading). So with plumbers:

- Run the missed-call audit first. If they answer nearly every call, do not sell Starter on missed calls.
- Lead with after-hours emergencies instead. Ask how many after-hours calls go to voicemail; one burst pipe at 2am is usually a higher ticket than a daytime repair [assumption; no after-hours ticket was sourced]. Put their own after-hours number into C × m.

## 5. The break-even line

At $497 a month [computed]:

| Job | Value | Jobs per month to cover the fee (revenue) | (gross profit at 50%) |
|---|---|---|---|
| Service call | $250 | **2.0** | 4.0 |
| Repair | $350 | **1.4** | 2.8 |
| Replacement | $7,500 | **0.07** (one every 15 months) | 0.13 (one every 7.5 months) |

**Say it like this: "Two recovered service calls a month pay for this. One recovered replacement pays for more than a year."** Then show the conservative case for their own numbers.

Do not say "one recovered job pays for this" unless the client's own average ticket is at least $497.

## 6. How to show it

1. Put three columns in the proposal: **Conservative** (bottom of every range, missed calls only), **Base** (benchmarks), **Yours** (after the audit or call-log export). Leave "Yours" blank until you have real data.
2. Every cell carries its label: client number, benchmark with source, or assumption.
3. After the pilot, replace m with the measured share of calls the AI answered, and b with real bookings from the pilot. That number goes in the renewal conversation.
4. Keep a running sheet of every client's measured answer rate and bookings. After 10 clients you will have the only neutral benchmarks in this market (the report's closing recommendation).

## 7. Blank worksheet

```
Client: ____________   Locations: __   Trade: HVAC / plumbing / both
C calls/month: ____  (source: call log / owner estimate)
m missed share: ____ (source: call log / audit / benchmark 14%-48%)
n lead share: ____   (benchmark 38%)
1-r lost share: ____ (benchmark 51%)
b booked share: ____ (benchmark 45%)
V job value: $____   (client average ticket)
g gross margin: ____ (client)
L web leads: ____   c_now: ____  c_new: ____

R_calls = C x m x n x (1-r) x b x V        = $______
R_web   = L x (c_new - c_now) x V           = $______
GP      = (R_calls + R_web) x g             = $______
GP / fee($497)                              = ____x
Break-even jobs (revenue) = 497 / V         = ____
ESTIMATE FROM YOUR NUMBERS, NOT A PROMISE.
```
