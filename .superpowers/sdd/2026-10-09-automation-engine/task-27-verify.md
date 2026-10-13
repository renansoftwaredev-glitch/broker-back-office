# Task 27 verification: Twilio own-account connection, numbers, Send text, status callbacks (checked against Twilio's own pages)

Checked on 2026-10-12. Sources: twilio.com/docs and Twilio's Help Center (support.twilio.com / help.twilio.com) only. Docs pages were downloaded with curl and read as text; Help Center articles were read through the Help Center's own article JSON (the pages are script-rendered). WebFetch was used for a first pass only. VERIFIED = a page says it; DIFFERS = a page says something different; NOT FOUND = no official page I read says it. Quotes are copied from the pages (each under 15 words). Two numbers (rows 7 and 9) were also recomputed locally with Node `crypto` to confirm the page values.

Short names (all `https://www.twilio.com/docs/` unless noted): WSEC = `usage/webhooks/webhooks-security`; SEC = `usage/security`; ACCT = `iam/api/account`; REQ = `usage/requests-to-twilio`; SVC = `messaging/services/api`; SVCPN = `messaging/services/api/phonenumber-resource`; SVCOV = `messaging/services`; IPN = `phone-numbers/api/incomingphonenumber-resource`; AVL = `phone-numbers/api/availablephonenumberlocal-resource`; PRICE = `phone-numbers/pricing`; MSG = `messaging/api/message-resource`; TRACK = `messaging/guides/track-outbound-message-status`; OBST = `messaging/guides/outbound-message-status-in-status-callbacks`; AOO = `messaging/tutorials/advanced-opt-out`; HOOKOV = `usage/webhooks/webhooks-connection-overrides`; SHARED = `usage/webhooks/webhook-shared-keys`; ERR(n) = `api/errors/n`. Help Center: H-PROXY = `help.twilio.com/articles/50535649249307`; H-OPT = `support.twilio.com/hc/en-us/articles/223134027`; H-RATE = `.../115002943027`; H-TRIAL = `.../360036052753`; H-429 = `.../360044308153`; H-RETRY = `.../48916449686299`; H-TF = `.../4411046744987`.

Counts: VERIFIED 55, DIFFERS 5, NOT FOUND 11 (71 rows).

## A. Webhook signature (brief "Verify first", first item)

| # | Fact as the brief states it | What the official page says | URL | Status |
|---|---|---|---|---|
| 1 | Callbacks for resources in an account are signed with that account's Auth Token | WSEC: "using your account auth token as the secret key." H-PROXY: the token must belong to "the same Twilio account (or subaccount) that owns the phone number or Messaging Service". | WSEC; H-PROXY | VERIFIED |
| 2 | An API key cannot check a signature (so the Auth Token is what the client pastes) | No page says an API key cannot validate. Pages only say the secret is the Auth Token (row 1) and that "By default, Twilio signs webhooks with your account authentication token" (SHARED). The conclusion (paste the Auth Token) still holds; the negative claim is unsupported, so do not write it into the app's words as a Twilio fact. | WSEC; SHARED | NOT FOUND |
| 3 | HMAC-SHA1 | SEC: "Sign the resulting string with HMAC-SHA1 using your AuthToken as the key". WSEC: "hashes the signature with the HMAC-SHA1 hashing algorithm". | SEC; WSEC | VERIFIED |
| 4 | Full URL plus POST params sorted by name | SEC: "sort all the POST parameters alphabetically (using Unix-style case-sensitive sorting order)"; then "append the variable name and value (with no delimiters) to the end of the URL string". Case-sensitive byte order, not locale order. | SEC | VERIFIED |
| 5 | Base64 | SEC step: "Base64-encode the resulting hash value." (WSEC itself never says base64; SEC does.) | SEC | VERIFIED |
| 6 | The URL is the full URL | SEC: "the full URL with the scheme, port, query string and any POST parameters". WSEC: "use the exact URL from Twilio including any URL-encoded characters ... If you decode or re-encode the URL, signature validation fails." HOOKOV: "Twilio doesn't include the fragment in the signature computation". So `?m=<id>` is signed as part of the URL; build the URL with the same scheme/host/path/query we gave Twilio, not from the proxied request. | SEC; WSEC; HOOKOV; H-PROXY | VERIFIED |
| 7 | Unit-test vector from the page's own example | SEC, self-contained: URL `https://example.com/myapp.php?foo=1&bar=2`; POST `Digits=1234, To=+18005551212, From=+14158675310, Caller=+14158675310, CallSid=CA1234567890ABCDE`; string `https://example.com/myapp.php?foo=1&bar=2CallSidCA1234567890ABCDECaller+14158675310Digits1234From+14158675310To+18005551212`; "Suppose your AuthToken is 12345"; signature `L/OH5YylLD5NRKLltdqwSvS0BnU=`. I recomputed HMAC-SHA1/base64 with token `12345` and got exactly `L/OH5YylLD5NRKLltdqwSvS0BnU=`. Use this as the unit-test vector. | SEC | VERIFIED |
| 8 | The webhooks-security page's own example can be the vector | WSEC example: URL `https://mycompany.com/myapp`; params `CallSid CA1234567890ABCDE, Caller +12349013030, Digits 1234, From +12349013030, To +18005551212`; signature `Np1nax6uFoY6qpfT5l9jWwJeit0=`. The Auth Token is read from an environment variable and never given, so it cannot be a vector. (Token `12345` gives `3KI2uRuYyAdhZIJXcpU0izDUzWI=`, not the page's value.) | WSEC | NOT FOUND |
| 9 | JSON-body / bodySHA256 variant | WSEC: "Twilio appends a bodySHA256 query parameter to your webhook URL. The parameter value is a SHA-256 hash of the raw JSON request body." SEC: value is "the hexadecimal representation of the SHA-256 hash of the request body"; do not use the JSON as POST params. WSEC example: URL `https://example.com/myapp?bodySHA256=5ccde7145dfb8f56479710896586cb9d5911809d83afbe34627818790db0aec9`, body `{"CallSid":"CA1234567890ABCDE","Caller":"+12349013030"}`, signature `hqeF3G9Hrnv6/R0jOhoYDD2PPUs=`. I confirmed SHA-256 hex of that body equals the page's `bodySHA256`. Status callbacks are form-encoded (row 11), so this variant is not needed for Task 27. | WSEC; SEC | VERIFIED |
| 10 | (extra) A token for the JSON example | The JSON example's Auth Token is not given either (token `12345` gives `hPXmLwIy3Fgqv1i9KPmH/HhQ6zo=`, not the page's value). Not usable as a vector. | WSEC | NOT FOUND |
| 11 | (extra) Status callbacks are form-encoded | TRACK: "POST requests with the Content-Type set to application/x-www-form-urlencoded". | TRACK | VERIFIED |
| 12 | (extra) Which token after a rotation | SEC: "use your previous AuthToken until the secondary one has been promoted to your primary AuthToken". ERR(57012) lists a non-promoted secondary token as a cause of failures. A client who rotates the token must paste the new primary one, or every callback fails 403. | SEC; ERR(57012) | VERIFIED |
| 13 | (extra) Some accounts sign with a shared key, not the Auth Token | SHARED (Public Beta): "The X-Twilio-Webhooks-Signature-Settings header tells you which secret signed a request." "When it's absent, Twilio signed with your account authentication token." A client with a Shared Key would fail our check. | SHARED | VERIFIED |
| 14 | (extra) Use every received parameter | WSEC: "Your integration with Twilio webhooks must support evolving parameter sets for signature validation." Sign over all received form fields, not a fixed list. | WSEC; OBST | VERIFIED |

## B. Account resource (brief item 2)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 15 | `GET /2010-04-01/Accounts/{sid}.json` fetches the account | ACCT: `GET https://api.twilio.com/2010-04-01/Accounts/{Sid}.json`, path parameter "The Account Sid that uniquely identifies the account to fetch". | ACCT | VERIFIED |
| 16 | Read it with the account's own Account SID + Auth Token (basic auth) | REQ: "use the Account SID as the HTTP Basic authentication username and the Auth Token as the password"; "Accounts examples use Account SID and Auth Token authentication." Main API key is "Equivalent to using your Account SID and Auth Token"; a Standard key cannot read `/Accounts`. | REQ; ACCT | VERIFIED |
| 17 | `status` is `active`, `suspended`, `closed` | ACCT: "Usually `active`, but can be `suspended` or `closed`." | ACCT | VERIFIED |
| 18 | `type` is `Trial` or `Full` | ACCT: "Either `Trial` or `Full` if it's been upgraded". | ACCT | VERIFIED |
| 19 | A wrong SID/token pair returns 401 | H-RETRY status table: 401 "Unauthorized", typical cause "Authentication failure"; ERR(20003) lists "wrong Account SID and Auth Token combination". ACCT itself never mentions 401. | H-RETRY; ERR(20003) | VERIFIED |
| 20 | A suspended or closed account still answers the fetch with `status` suspended/closed | No page says what a fetch returns for such an account. ERR(20003) lists "The account is suspended or closed." as a cause of Permission Denied, and ERR(20005) "Account not active" covers "can't place calls, send messages". So the daily poll may see 401/20003 or 20005 instead of `status: suspended`. | ERR(20003); ERR(20005) | NOT FOUND |
| 21 | `type = Full` means the account can text anyone (only Trial is refused) | ERR(21608): "Your upgraded account doesn't have an approved primary compliance profile, which is required for unrestricted messaging." and such accounts "can only send messages to phone numbers you've verified". H-RATE: a net-new upgrade without an approved Business Primary Customer Profile is "capped at 20,000 messages per day". So a Full account can still be restricted. | ERR(21608); H-RATE | DIFFERS |

## C. Messaging Services (brief item 3)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 22 | Create with `FriendlyName` | SVC: `POST https://messaging.twilio.com/v1/Services`; FriendlyName required, "It can be up to 64 characters long." | SVC | VERIFIED |
| 23 | `InboundRequestUrl` receives inbound messages | SVC: "The URL we call using `inbound_method` when a message is received by any phone number or short code in the Service." `InboundMethod` default POST. Null means "receiving inbound messages is disabled". | SVC | VERIFIED |
| 24 | The service's `InboundRequestUrl` is what gets inbound texts | SVC: "If the use_inbound_webhook_on_number field is enabled then the webhook url defined on the phone number will override the inbound_request_url". SVCOV: the Console default is "Defer to sender's webhook". The API page gives no default for `UseInboundWebhookOnNumber` (the docs' sample response shows `true`). Created without setting it false, a number's own SmsUrl (an old app, GoHighLevel) can still win. | SVC; SVCOV | DIFFERS |
| 25 | `StatusCallback` on the service; each message sets its own | SVC: StatusCallback "The URL we should call to pass status updates". MSG: if sent with `MessagingServiceSid`, "Twilio uses this URL instead of the Status Callback URL of the Messaging Service". | SVC; MSG | VERIFIED |
| 26 | Add a number to a service | SVCPN: `POST https://messaging.twilio.com/v1/Services/{ServiceSid}/PhoneNumbers`, `PhoneNumberSid` (the `PN…` SID) required. | SVCPN | VERIFIED |
| 27 | A number can sit on only one service | ERR(21712): "A sender can belong to only one Messaging Service at a time." Remove it from the old service first; "Removing it from a Service does not release the number". | ERR(21712) | VERIFIED |
| 28 | (extra) Adding the same number twice to the same service | ERR(21710) (a warning): the number is "already associated with the same Messaging Service Sender Pool". Treat as success for the "pressed twice" test. | ERR(21710) | VERIFIED |
| 29 | Limit on numbers per service | SVCPN: "Each Service can have no more than 400 phone numbers by default." ERR(21714): "up to a total of 400 Twilio phone numbers and short codes and only one Alpha Sender per country". The brief's 1–10 per click is well under it. | SVCPN; ERR(21714) | VERIFIED |
| 30 | Limit on the number of Messaging Services per account (the app makes one per Trifecta client, several per shared account) | No page I read states one. | SVC; SVCOV | NOT FOUND |
| 31 | The account's number list shows "used elsewhere: on another Messaging Service" | The IncomingPhoneNumber resource has no Messaging Service field (fields include `smsUrl`, `smsApplicationSid`, `statusCallback`, `trunkSid`, `bundleSid`). Membership is only visible per service. | IPN | NOT FOUND |
| 32 | (extra) How to see which service holds a number | SVCPN: `GET https://messaging.twilio.com/v1/Services/{ServiceSid}/PhoneNumbers` lists a service's numbers; `GET https://messaging.twilio.com/v1/Services` lists services (SVC: default page size 50, maximum 1000). Walk every service. | SVCPN; SVC | VERIFIED |

## D. IncomingPhoneNumber (brief item 4)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 33 | List the account's numbers | IPN: `GET https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/IncomingPhoneNumbers.json`; `pageSize` "default is 50, and the maximum is 1000"; `PhoneNumber` filter. | IPN | VERIFIED |
| 34 | Buy: required params | IPN: `POST .../IncomingPhoneNumbers.json`; `phoneNumber` "required if AreaCode is not passed", `areaCode` "required if PhoneNumber is not passed". Buy by `PhoneNumber` (E.164). | IPN | VERIFIED |
| 35 | `SmsUrl` / `StatusCallback` on the number vs the service | IPN: "If an sms_application_sid is present, we ignore all sms_*_url values". Number `smsUrl`: "The URL we call when the phone number receives an incoming SMS message." Whether it beats the service depends on row 24. The page does not say that the number's `statusCallback` is a message status callback. | IPN; SVC | VERIFIED |
| 36 | Release a number | IPN: `DELETE .../IncomingPhoneNumbers/{Sid}.json`; "releases it from your account ... will stop charging the monthly fee." "Twilio might reclaim and assign the number to another customer". | IPN | VERIFIED |
| 37 | Buying a US local number needs no Address or Bundle (the brief passes neither) | IPN/AVL: `addressRequirements` is "none, any, local, or foreign"; "Some regions require a Bundle". No page says US local is always `none`. | IPN; AVL | NOT FOUND |

## E. AvailablePhoneNumbers Local and pricing (brief item 4 and "Verify first")

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 38 | Search local numbers by area code | AVL: `GET https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/AvailablePhoneNumbers/{CountryCode}/Local.json`; `areaCode` integer, "Applies to only phone numbers in the US and Canada." | AVL | VERIFIED |
| 39 | Useful filters | AVL: `smsEnabled`, `mmsEnabled`, `voiceEnabled`, `excludeAllAddressRequired` ("Whether to exclude phone numbers that require an Address"), `pageSize`. Each result has `phoneNumber`, `friendlyName`, `addressRequirements`, `capabilities`. | AVL | VERIFIED |
| 40 | The search result carries no price | AVL fields: friendlyName, phoneNumber, lata, locality, rateCenter, region, postalCode, isoCountry, addressRequirements, beta, capabilities. No price. | AVL | VERIFIED |
| 41 | Monthly price from Pricing API `PhoneNumbers/Countries/US` | PRICE: `https://pricing.twilio.com/v1/PhoneNumbers/Countries/{Country}`; `phone_number_prices` with `number_type` "local, mobile, national, or toll free", `base_price` "The retail price per month", `current_price` "accounts for any volume or custom price discounts"; sample `"current_price" : "1.00"`, `"price_unit" : "USD"`. The price is per number type (local), not per number or area code. | PRICE | VERIFIED |
| 42 | The client's Account SID + Auth Token may call the Pricing API | PRICE says: "Use your API key SID as the username and your API key secret as the password." Its example uses an API key. Per REQ a Main key equals Account SID + Auth Token, so it should work, but the Pricing page does not say so. | PRICE; REQ | NOT FOUND |

## F. Sending a message and its statuses (brief item 7)

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 43 | `POST /Accounts/{sid}/Messages.json` with `MessagingServiceSid`, `To`, `Body`, `StatusCallback` | MSG: `POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json`; `to` required; `messagingServiceSid` "required if From is not passed"; Body "Can be up to 1,600 characters". | MSG | VERIFIED |
| 44 | `StatusCallback` rules | MSG: "URL must contain a valid hostname and underscores are not allowed." Query string allowed (`?m=<id>`); it is part of the signed URL (row 6). | MSG; TRACK | VERIFIED |
| 45 | Create accepts no idempotency key (so sends stay at most once, a lost outcome is `unknown`) | The Message create parameters contain no idempotency parameter or header; the Help Center retry article gives no Messages-specific dedupe either. (Other Twilio APIs have one; Messages does not.) The brief's design is right. | MSG; H-RETRY | NOT FOUND |
| 46 | Status values and their order | MSG: "Possible values: accepted, scheduled, canceled, queued, sending, sent, failed, delivered, undelivered, receiving, received, or read (WhatsApp only)"; `partially_delivered` is "[Deprecated]". `read`: "Channels supported: RCS and WhatsApp." OBST: "If sending is successful: sent, otherwise failed. If delivery is successful: delivered, otherwise undelivered". Messaging Service: accepted then queued, then sending, sent, delivered. | MSG; OBST | VERIFIED |
| 47 | The first status, and callbacks for it | MSG: with `MessagingServiceSid` and no `From`, "the Message resource's initial Status value is accepted". OBST: "A status callback request is not sent for the initial status of a newly created Message resource." | MSG; OBST | VERIFIED |
| 48 | (not stated in the brief; the route's logic assumes) Callbacks arrive in order | TRACK: "there is no guarantee that the status callback requests always arrive at your endpoint in the order they were sent." Never let `sent` overwrite `delivered`. | TRACK | DIFFERS |
| 49 | Callback fields the route reads | TRACK sample: `AccountSid`, `From`, `MessageSid`, `MessageStatus`, `SmsSid`, `SmsStatus`; MSG: "additionally MessageStatus and ErrorCode". `RawDlrDoneDate` on delivered/undelivered. Properties "vary by messaging channel and event type and are subject to change". | TRACK; MSG | VERIFIED |
| 50 | The route should answer 200 | TRACK: "Your response to Twilio's status callback request should have an HTTP status code of 200 (OK)." | TRACK | VERIFIED |
| 51 | Opt-out error 21610 | ERR(21610) "Attempt to send to unsubscribed recipient". H-OPT: later sends "will be met with a 400 response from our API, along with Error Code 21610". It is a synchronous 400. | ERR(21610); H-OPT | VERIFIED |
| 52 | Invalid number: 21211, 21614 | ERR(21211): "The To phone number in your API request is not a valid phone number or is incorrectly formatted." ERR(21614): "not a valid mobile number" (likely a landline). Also ERR(21635) landline in some countries. | ERR(21211); ERR(21614); ERR(21635) | VERIFIED |
| 53 | Unregistered US 10DLC: 30034 | ERR(30034): "Twilio blocks messages to U.S. numbers when you send from a +1 10DLC number that is not associated with an approved A2P 10DLC Campaign." The page does not say whether it arrives on the create call or in a callback. 30035 = number still being configured (wait up to 24 h). | ERR(30034); ERR(30035) | VERIFIED |
| 54 | One code for "the account's balance is empty" | No balance-specific code exists. ERR(20005) "Account not active" covers: balance "reached $0 or below", a trial "not yet upgraded or activated", a suspended parent, or a Terms of Service review; no HTTP status is given. Asynchronously, ERR(30002) "Account suspended": "Twilio accepted the message for queueing, but your account was suspended". So "Add funds" is only one of several causes. | ERR(20005); ERR(30002) | DIFFERS |
| 55 | (extra) Codes for a service with no usable sender | ERR(21704): "The Messaging Service contains no phone numbers". ERR(21703): senders exist but "none of them can send the requested message". Hold-worthy (setup problem), not recipient-permanent. | ERR(21703); ERR(21704) | VERIFIED |
| 56 | (extra) Other recipient-permanent codes | ERR(30003) unreachable handset, ERR(30005) unknown handset, ERR(30006) landline or unreachable carrier, ERR(30007) filtered, ERR(21408) destination disabled in Geo Permissions. | ERR(30003), (30005), (30006), (30007), (21408) | VERIFIED |

## G. Status callback retry behaviour

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 57 | (not stated in the brief; the design assumes a callback is not lost) Twilio retries a failed callback | HOOKOV defaults: retry count "1", retry policy "ct" (TCP connect or TLS failure only), connect timeout 5000 ms, read timeout 15000 ms, total 15000 ms. "4xx retries on any 4xx ... 5xx retries on any 5xx" only if set. So by default our 500 or a slow response is not retried; one retry happens only if the connection fails. The page is about webhooks in general, not status callbacks specifically. | HOOKOV | DIFFERS |

## H. Rate limits

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 58 | MPS per number type | H-RATE table: US & CA Toll Free "3"; any SMS-capable number to other countries "10"; Short Code (US, CA, UK) "100"; A2P 10DLC "Varies" (Campaign MPS). The row for a US local number is not shown in the table text; Canada local "1". A US long code can send "one message segment ... per second" (ERR(30001)). Each queue holds 10 hours of segments; ERR(30001): "Messages can only be queued for 10 hours and then they automatically fail." | H-RATE; ERR(30001); H-TF | VERIFIED |
| 59 | REST API 429 / 20429 | ERR(20429): "exceeds allowed concurrency to Twilio's REST API (HTTP 429 Too Many Requests). Requests that receive 429 responses aren't processed and are safe to retry". H-429: "always safe to retry". H-RETRY: "respect the Retry-After header if present". | ERR(20429); H-429; H-RETRY | VERIFIED |
| 60 | The concurrency number | No page gives the limit. | ERR(20429); H-429 | NOT FOUND |
| 61 | (extra) Daily and queue limits that surface as errors | H-RATE: net-new upgrades without an approved Business Primary Customer Profile "capped at 20,000 messages per day". ERR(30022): carrier rejects traffic over the registered Campaign's rate. | H-RATE; ERR(30022) | VERIFIED |

## I. Trial-account restrictions

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 62 | Trial sends only to verified recipients | H-TRIAL: "Outbound messages ... can only be sent to a verified phone number." ERR(21608) is the error. | H-TRIAL; ERR(21608) | VERIFIED |
| 63 | Prefix text on trial messages | H-TRIAL: it will begin with "Sent from a Twilio Trial account". | H-TRIAL | VERIFIED |
| 64 | (extra) Trial limits that matter if a trial were connected | H-TRIAL: "maximum of 50 messages per day", error 63038; one Twilio number; "We do not allow the purchase of numbers on trial subaccounts." The app refuses Trial at connect (row 18), so these are never hit. | H-TRIAL | VERIFIED |

## J. STOP and opt-out

| # | Fact | What the official page says | URL | Status |
|---|---|---|---|---|
| 65 | Twilio handles STOP itself | H-OPT: "By default, Twilio handles standard English-language reply messages such as STOP, UNSUBSCRIBE, STOPALL or CANCEL for Toll-Free and Long Code messages". AOO lists STOP, UNSUBSCRIBE, END, QUIT, STOPALL, REVOKE, OPTOUT, CANCEL. "Only single-word messages will trigger the block." | H-OPT; AOO | VERIFIED |
| 66 | Twilio still passes the reply to our inbound webhook | H-OPT: "we will create a 'block list' entry on our side, and then pass the message on to your webhook." Applies only when the inbound URL reaches us (row 24). | H-OPT | VERIFIED |
| 67 | Opt-back-in | H-OPT: "START, YES and UNSTOP"; "users' START replies must be sent toward the same sender ID that they originally sent the STOP message toward". | H-OPT | VERIFIED |
| 68 | The block is per sender (not per client) | H-OPT: STOP "only apply to the most recent number that messaged the recipient"; with a Messaging Service two records are made (number and service), and "any other senders within the service will not be blocked" unless the service's sender selection is used. | H-OPT | VERIFIED |
| 69 | What the app must do | H-OPT: Twilio recommends "blocking numbers on your side when one of these message responses is received at your webhook." AOO: Advanced Opt-Out "is disabled by default"; once enabled, inbound requests carry `OptOutType` of "START, STOP, or HELP", and "we don't recommend sending another Message back". Without Advanced Opt-Out, `OptOutType` is absent and HELP/INFO is not forwarded, so the app reads the keyword text itself. | H-OPT; AOO | VERIFIED |
| 70 | The app can read Twilio's block list through the API | AOO: "Advanced Opt-Out currently does not support changing or reporting on blocked phone numbers via the Console or the REST API." H-OPT points to a Consent Management API in the Compliance Toolkit, not verified here. So the app must keep its own suppression list (from inbound STOP and from 21610). | AOO; H-OPT | NOT FOUND |
| 71 | (extra) Short codes | H-OPT: "By default, Twilio will not handle opt-out, opt-in or help keywords for short code numbers". Not relevant to long-code sends. | H-OPT | VERIFIED |

Counts (per row above, 71 rows, recounted by script): VERIFIED 55, DIFFERS 5, NOT FOUND 11.

## What the build must do differently (DIFFERS / NOT FOUND rows only)

1. Rows 7, 8, 10 (signature vector): the unit test must use the SEC vector (token `12345`, `https://example.com/myapp.php?foo=1&bar=2`, signature `L/OH5YylLD5NRKLltdqwSvS0BnU=`). Do not use the WSEC page's values: it gives no token.
2. Row 2: do not tell users "API keys cannot check signatures" as a Twilio fact. Say "Twilio signs with your Auth Token". Rows 12 and 13: a rotated token (use the primary) or a Shared Key (`X-Twilio-Webhooks-Signature-Settings` header present) makes every callback fail 403; show that cause on the card.
3. Rows 20, 54: do not rely on `status = suspended` alone. In the daily poll and in `checkTwilio`, also treat a 401/20003 body and an error 20005 as "account not active", and use one neutral message ("Twilio says this account is not active. Check billing or status in Twilio, then press Check again"). Balance is only one cause of 20005. Map async 30002 on a callback to the same hold.
4. Row 21: `type = Full` is not enough. Add `TWILIO_21608` as a hold-class code (with words about finishing Twilio's business profile and verified-recipient limits) and mention the 20,000/day cap for net-new upgrades; do not promise "Full = can text anyone".
5. Row 24: create the Messaging Service with `UseInboundWebhookOnNumber=false` explicitly (and update the existing one to false on reuse), or inbound texts and STOP replies go to the number's old SmsUrl/app and never reach `/api/hooks/twilio/inbound`.
6. Rows 30, 31: "used elsewhere" cannot come from the IncomingPhoneNumbers list. List every Messaging Service and its `PhoneNumbers` (rows 31 to 32), and also treat error 21712 on attach as "used elsewhere" and 21710 as success. No known cap on services per account: do not assume one.
7. Row 37: search with `ExcludeAllAddressRequired=true`, and refuse (with words) a number whose `addressRequirements` is not `none`; the buy call passes no Address or Bundle.
8. Row 42 (with row 41): the Pricing page shows only API-key auth. Try Account SID + Auth Token (a Main-key equivalent), and if it returns 401/403 refuse to buy rather than show a guessed price. The price is per number type (local), not per number.
9. Row 45: Twilio gives no idempotency key for Messages, so the brief's at-most-once rule and `unknown` outcome are correct; add no retry on a lost create. Treat 429/20429 as retry-safe only where the request is known not to have been processed (a 429 body is never processed).
10. Rows 48, 57: callbacks arrive out of order and a failed callback is retried at most once, only on connect/TLS failure (a 5xx from us is not retried). The route must only move a message forward (never `sent` over `delivered`), answer 200 for any callback it ignores, and a message stuck at `sent` should be re-read from `GET /Messages/{sid}.json` by a poll.
11. Row 60: no concurrency figure exists; back off on 429 using `Retry-After` when present.
12. Row 70: Twilio's block list is not readable by API. The app must keep its own opt-out list from inbound STOP keywords (single word, case-insensitive; `OptOutType` only appears if Advanced Opt-Out is on) and from 21610, and must not rely on asking Twilio before a send.
