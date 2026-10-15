# Recipes: Zapier, Make and n8n

How a client connects Trifecta to Zapier, Make or n8n, both ways. Leads come **in** to an inbound webhook made with the tool's preset
(Settings → Connections → "Bring in leads from other tools"). Records go **out** with the workflow step "Send a webhook" to an outbound
webhook whose address the tool gives you.

The JSON blocks marked `json lead` are tested: `tests/unit/connectors/recipes.test.ts` maps each one with its preset, so this page and the
presets in `src/lib/automation/webhooks.ts` cannot drift apart.

## The rules for every tool

- **The key goes in a header, never in the address.** Each lead source has its own key, shown once when it is made. The tool sends it in
  the header `x-trifecta-key`. A wrong or missing key is answered `401` and nothing is saved.
- **Why a header key and not a signature.** Zapier's webhooks can set headers but cannot compute a signature. Make (its Hash functions
  module) and n8n (its Crypto node) can compute an HMAC, but a Standard Webhooks signature also needs an id and a timestamp built the same
  way on every run, which is easy to get wrong. So all three use the header key. Any form or tool that can sign uses the generic preset.
- **What a lead may carry.** `first_name`, `last_name`, `email`, `phone`, `source` and `message`, plus `id` (a lead sent twice with the
  same id is saved once). Send at least a name, an email or a phone. Phone numbers are read as US numbers unless they start with `+`.
- **Where a lead came from.** `source` names it. When `source` is left out, `utm_source`, `utm_medium` and `utm_campaign` name it instead
  (like `facebook / paid_social / fall_tune_up`). A contact keeps the first source it was given: a later lead never changes it.
- **`message`** is kept when the client has a custom contact field with the key `message`; otherwise it is left out.
- **Consent.** A lead from these tools records no consent on its own, so no text goes to it until the person agrees (the same rule as every
  other inbound lead). Emails follow the client's sending rules.
- **Answers.** `200` saved (or already saved), `400` not JSON, `401` wrong key, `404` no such address or switched off, `413` larger than
  256 KB, `429` more than 120 posts a minute to one address, `500` a fault on our side (safe to send again).

## Zapier

Webhooks by Zapier needs a paid Zapier plan (Professional or above).

### Leads into Trifecta

1. In Trifecta, open Settings → Connections and press **Set up** on Zapier. Copy the address and the key.
2. In your Zap, after the trigger (a form, an ad, a sheet), add an action: **Webhooks by Zapier**, event **POST**.
3. Paste the address into **URL**. Set **Payload Type** to **JSON**.
4. Under **Data**, add the names below and map each to your trigger's answer.
5. Under **Headers**, add `x-trifecta-key` with the key as its value.
6. Press **Test step**. Trifecta's card then shows "Lead received" with the time.

```json lead
{
  "id": "zap-1001",
  "first_name": "Maria",
  "last_name": "Lopez",
  "email": "maria.lopez@example.com",
  "phone": "(312) 555-0142",
  "message": "Can someone look at my furnace this week?",
  "utm_source": "facebook",
  "utm_medium": "paid_social",
  "utm_campaign": "fall_tune_up"
}
```

### Records out of Trifecta

1. In Zapier, start a Zap with the trigger **Webhooks by Zapier → Catch Hook** and copy its URL.
2. In Trifecta, add an outbound webhook with that URL and tick the values it may carry.
3. In a workflow, add the step **Send a webhook**, choose that webhook and tick the values to send.
4. Test the workflow with a contact; Zapier's trigger shows the record.

Catch Hook does not show headers, so Zapier cannot check the signature. Use **Catch Raw Hook** if you want to check it in a Code step.

```json
{
  "type": "trifecta.workflow.step",
  "timestamp": "2026-10-14T19:05:00.000Z",
  "data": { "contact": { "first_name": "Maria", "email": "maria.lopez@example.com", "phone": "+13125550142" } }
}
```

## Make

Check Make's own plan page for what your plan includes; Make bills you for it, not Trifecta.

### Leads into Trifecta

1. In Trifecta, press **Set up** on Make and copy the address and the key.
2. In your scenario, add **HTTP → Make a request**.
3. **URL**: the address. **Method**: POST.
4. **Headers**: add `x-trifecta-key` with the key as its value.
5. **Body content type**: application/json. **Body input method**: JSON string, then the names below mapped to your earlier modules.
6. Press **Run once**. Trifecta's card then shows "Lead received".

```json lead
{
  "id": "make-2001",
  "first_name": "James",
  "last_name": "Carter",
  "email": "james.carter@example.com",
  "phone": "+13125550157",
  "source": "Website form",
  "message": "Quote for a new AC unit, please."
}
```

### Records out of Trifecta

1. In Make, start a scenario with **Webhooks → Custom webhook** and copy its address.
2. In Trifecta, add an outbound webhook with that address and tick the values it may carry.
3. In a workflow, add **Send a webhook** and tick the values to send.
4. Make reads the body below. To check the signature, compute an HMAC-SHA256 with the Hash functions module (Standard Webhooks:
   `webhook-id`, `webhook-timestamp` and the body joined by dots, with the secret after `whsec_` decoded from base64).

```json
{
  "type": "trifecta.workflow.step",
  "timestamp": "2026-10-14T19:05:00.000Z",
  "data": { "contact": { "first_name": "James", "last_name": "Carter", "tags": ["new_lead"] } }
}
```

## n8n

The HTTP Request node is one of n8n's core nodes. Trifecta does not run n8n for you.

### Leads into Trifecta

1. In Trifecta, press **Set up** on n8n and copy the address and the key.
2. In your workflow, add an **HTTP Request** node. **Method**: POST. **URL**: the address.
3. Turn on **Send Headers**: name `x-trifecta-key`, value the key (or save it as a **Header Auth** credential with that name).
4. Turn on **Send Body**: **Body Content Type** JSON, then the names below.
5. Press **Execute step**. Trifecta's card then shows "Lead received".

```json lead
{
  "id": "n8n-3001",
  "first_name": "Priya",
  "email": "priya.shah@example.com",
  "phone": "+1 312 555 0163",
  "utm_source": "google",
  "utm_medium": "cpc"
}
```

### Records out of Trifecta

1. In n8n, start a workflow with a **Webhook** node (HTTP Method POST) and copy its production URL (it works once the workflow is published).
2. In Trifecta, add an outbound webhook with that URL and tick the values it may carry.
3. In a workflow, add **Send a webhook** and tick the values to send.
4. To check the signature, use the **Crypto** node's Hmac action (SHA256, Base64) as described under Make.

```json
{
  "type": "trifecta.workflow.step",
  "timestamp": "2026-10-14T19:05:00.000Z",
  "data": { "contact": { "first_name": "Priya", "source": "google / cpc" } }
}
```
