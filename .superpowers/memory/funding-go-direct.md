---
name: funding-go-direct
description: "Today Ashley submits Trifecta's funding applications on a 60/40 split; the goal is to go direct to lenders and drop the split"
metadata:
  node_type: memory
  type: project
  originSessionId: 1b2f91e6-6b8c-4d5f-a02a-c718b0e02e9d
  modified: 2026-10-10T11:23:11.410Z
---

As of 2026-10-10, funding works like this. Ashley, an outside funding partner, sends Trifecta's client applications to lenders, and each deal is split 60/40. Renan's GHL "Funding" pipeline has a "Sent to Ashley" stage plus "Ashley Share" and "Ashley Invoice Paid" fields.

Renan's goal is "do everything ourselves so we dont have to be 60/40". Trifecta wants its own lender relationships, which is what the funding pack's lender programs hub, agreements and submissions are for.

**Why:** the funding pack exists to remove the middleman and keep the full fee and commission.

**How to apply:**
- Do not build a partner or referral split into the funding money section by default.
- If Renan says some deals still go through Ashley during the switch, a single partner-share line on the money section is the small add. Offer it; do not build it unasked.
- Related: [[staging-hosting]] (FR33: funding is internal), [[pipelines-own-design]].
