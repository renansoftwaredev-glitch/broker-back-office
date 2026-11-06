# Audit accuracy research: what raw HTML shows for each builder and widget

Read-only research, 2026-11-06, for the "smarter reading only" upgrade (no paid rendering service). Code read on branch `feat/automation-engine`: `src/lib/business-audit/{parse,site-rules,fingerprints,pick,reader,speed,server,thresholds}.ts` and spec `docs/superpowers/specs/2026-10-10-audit-tool-design.md` §3–5, §5.11–5.12.

## 0. Method, and two facts about the code today

**Files.** Everything downloaded is in `C:\Users\Renan\Desktop\AI CRM Platform Worktrees\audit-research\<site>\` (outside any repo): `robots.txt`, `manifest.json`, `raw/*.html` (curl-style fetch), `rendered/*.html` and `rendered/*.json` (DOM, visible text, shadow-root and frame scan, full request list), and `analysis.json`. Widget observations are in `_widgets\observe.json`. The throwaway scripts are in the session scratchpad, not in any repo.

**How it was read.**
- robots.txt first, with the repo's own `robotsFrom`/`isAllowed` for the token `TrifectaAuditResearch`, and the user agent `TrifectaAuditResearch/1.0`.
- Raw fetches were at least 1.2 s apart per site. Public pages only: no query strings, no forms submitted, no logins.
- Up to 5 pages per site: home, plus the first same-site links matching contact, booking, services and about.
- A page that redirected off the site was dropped, as the audit's reader refuses such a redirect. One case: tribeca's "contact" link ended on `ayaskincare.zenoti.com`.
- Rendering used the repo's Playwright 1.64 Chromium, desktop 1366×900. Each page waited for network idle (up to 15 s), then 8 scroll steps of 0.5 s, then 8 s more.
- Images, media and fonts were aborted to keep the load light (they are still listed in the request list). Rendered page loads were 4 s apart per site.
- A rendered load fetches its subresources in a burst, as any browser does. That part is not 1 request per second.
- Nothing was clicked, so a form or chat that opens only on a click is not in the rendered DOM.

**Current findings.** The audit's own `parsePage` ran on each raw page, then `siteFindings`. https values were all set to "fine", and the pack was a synthetic one that asks for prices, financing and membership on every site, so that all 10 lacks get a verdict.
- With the real packs: med spa asks for membership and financing; plumbing, HVAC and roofing ask for financing; law asks for none. Insurance and credit have no pack, so they get no offer lacks.
- `detect(pages, [])` was used, as `server.ts:155` does.

**Truth.** A script suggested the truth from the rendered DOM, the frames, the shadow roots, the visible text (`innerText`) and the request list. A contact form means 2+ text/email/tel fields including email or tel, or a textarea; a newsletter-only email box is not one. Every false gap and every unclear cell was then checked by hand in the saved files. Three suggestions were overruled by hand: minimale chat (unclear), goodcircle prices (true gap), and KSK form (unclear).

**Fact 1 (code).** `server.ts:155` calls `detect(site.pages, [])`, so the speed test's request list is never used for the booking, chat or tool findings. Spec §5.4 says the network request list "finds widgets that scripts load after the page opens". The speed check also runs after the pages check (spec §4.2), and it keeps only hostnames (`speed.ts`, `request_hosts`), not paths.

**Fact 2 (code).**
- `parsePage` counts `<form>` tags only. Fields outside a `<form>` are not counted.
- It keeps the host of an iframe's `src`, not its path.
- It reads no inline script or JSON text.
- Any `<form>` passes `no_web_form`, including a search box, a newsletter box or a cart form.

## 1. Builders: what the raw HTML shows

"Observed" names the sites measured here (folder names above; the domains are in section 3). Nothing in this table comes from a builder's own documentation: no builder documents these markers, so each row is observation only.

| Builder | Signature in raw HTML (observed) | Contact form in raw HTML | Native booking and chat | Not in raw HTML until scripts run |
|---|---|---|---|---|
| GoHighLevel / LeadConnector site or funnel | No generator meta. `window.__NUXT__=` and `<script id="__NUXT_DATA__">`. Assets on `stcdn.leadconnectorhq.com/_preview/…`, `images.leadconnectorhq.com`, `assets.cdn.filesafe.space`; calls to `backend.leadconnectorhq.com`. (trifecta, prestigious, cisco) | **No `<form>` tag.** The form builder is server-rendered: `<div class="hl-app" data-ghl-form-element="form">`, `<section id="form-builder" class="hl_form-builder--main">`, and inputs carrying `data-q="email"` and `data-required="true"`. The `__NUXT_DATA__` payload holds `"formId"` and `"formData"`. An embedded form is an `<iframe src="https://<host>/widget/form/<id>">`, where the host is `api.leadconnectorhq.com` or the agency's white-label domain (cisco: `secure.shoppingforquotes.com`). (trifecta, prestigious, cisco, beautyfix) | **Calendar:** only data in raw. `__NUXT_DATA__` holds `"calendarId"`, `"calendarData"` and the element type `"c-calendar"`, and the CSS has `.calendar-<id>` rules. The calendar UI renders after scripts and calls `backend.leadconnectorhq.com/calendars/<id>/free-slots`. A booking link can sit only in inline script config (trifecta home: `calendarUrl: "https://widget.<own domain>/widget/bookings/<slug>"`). **Chat:** site-level custom code is stored in `__NUXT_DATA__` as an escaped string: `\u003Cscript src=\"https:\u002F\u002Fwidgets.leadconnectorhq.com\u002Floader.js\" data-resources-url=…chat-widget/loader.js`. After scripts it is a `<chat-widget>` element with a shadow root. (prestigious) | The calendar UI, the chat bubble and the inputs inside a form iframe. |
| Wix | `<meta name="generator" content="Wix.com Website Builder">`; scripts on `static.parastorage.com`; `window.viewerModel`, `window.thunderboltVersion`. (plumbgurus, rjmedspa, westonmock) | **Yes, a `<form>` server-rendered:** `<form id="comp-…" class="… wixui-form">`. (all three) | **Bookings:** links to `/book-online` (rjmedspa). **Wix Chat:** in raw only as JSON in the viewer model: `"appDefinitionName":"Wix Chat"`, `"appDefinitionId":"14517e1a-3ff0-af98-408e-2bd6953c36a2"`, `"widgetUrl":"https:\/\/engage.wixapps.net\/chat-widget-server\/renderChatWidget\/index"`. After scripts it is an iframe on `engage.wixapps.net`. The site without chat (westonmock) has none of these strings. | The chat iframe. |
| Squarespace | Comment `<!-- This is Squarespace. -->`; `Static.SQUARESPACE_CONTEXT`; `static1.squarespace.com`, `assets.squarespace.com`, `definitions.sqspcdn.com`; `<body id="collection-…">`. (alea, minimale, goodcircle) | **The form block has no `<form>` in raw.** It is a `<div class="… sqs-block-form form-block">` plus `<script type="application/json" class="sqs-form-block-context">` with `"formFields":[…]`; the `<form>` appears after scripts (goodcircle /contact). The newsletter block is a real `<form class="newsletter-form">` in raw (alea, minimale), which today passes `no_web_form`. | No native booking or chat seen. Third-party booking was embedded: Vagaro on alea's /appointments (`www.vagaro.com/resources/WidgetEmbeddedLoader/<id>` script in raw) and Boulevard on minimale (inline script that loads `static.joinboulevard.com/injector.min.js`). Squarespace Scheduling (Acuity) was observed as `<name>.as.me/schedule/…` links (pickupnatural.co.uk, `_widgets`). | The form block's fields; booking iframes. |
| WordPress (Elementor, Divi, form plugins) | `<meta name="generator" content="WordPress …">`; `/wp-content/`; body classes `wp-theme-<theme>`, for example `wp-theme-hello-elementor` and `wp-theme-Divi`. (skinney, tribeca, cosmo) | **Elementor:** `<form class="elementor-form" method="post" name="…">` in raw (skinney, cosmo). Elementor's search form, `<form class="elementor-search-form">`, also counts as a form today. Contact Form 7 (cosmo) and Gravity Forms (tribeca) plugin assets load, but no `wpcf7-form` or `gform_wrapper` form was on the pages read, so their raw markup is **unverified** here. WPForms was not seen. | Whatever is embedded: Calendly, Boulevard and a GHL chat on `beta.leadconnectorhq.com` (skinney); a Zenoti booking link and CallRail (tribeca). | Iframe and widget contents. |
| Webflow | `<meta content="Webflow" name="generator">` (not on rock-plumbing); `<html data-wf-domain data-wf-page data-wf-site>`; `cdn.prod.website-files.com`; comment `<!-- This site was created in Webflow. -->`. (willow, rockplumbing) | **Yes, in raw:** `<form id="wf-form-Contact-Form" name="wf-form-…" data-name="…" method="get">`. | None seen. | Elfsight reviews widget (willow). |
| Duda | `<body id="dmRoot" class="dmRoot …">`; `window.dmAPI`, `var _dm_gaq`; `static.cdn-website.com`, `irp.cdn-website.com`, `lirp.cdn-website.com`, `ms-cdn.multiscreensite.com`. (schrock, ksk) | **Yes, in raw:** `<form method="post" class="dmRespDesignRow" locale="ENGLISH" id="…">` (schrock). | ksk embeds Thryv LiveSite: a raw `<script src='//mpactions.superpages.com/actionthru/js/dxmscript.min.js'>`. After scripts it adds a menu with "Schedule Now" and "We'd love to hear from you" links to `go.thryv.com/site/<id>/action/<id>?mode=embed`, and calls `www.vcita.com/widgets/active_engage/…`. | The LiveSite menu and its booking and contact actions. |
| GoDaddy Website Builder | `<meta name="generator" content="Starfield Technologies; Go Daddy Website Builder 8.0.0000">`; `img1.wsimg.com`; `<body class="x x-fonts-…">`. (coldmountain, highend) | **Yes, in raw:** `<form aria-live="polite" data-ux="Form" class="x-el x-el-form …">`. | None seen. coldmountain also embeds a Fillout form (`embed.fillout.com` frame after scripts). | The Fillout frame contents. |
| Shopify | `var Shopify`, `Shopify.theme`, `window.ShopifyPay`; `cdn.shopify.com`. (flawless) | Yes: a contact form on /contact. The cart, search and newsletter `<form>`s on every page also pass today. | Boulevard booking links `https://www.joinblvd.com/b/<slug>/widget#/locations` in raw. | Elfsight reviews. |
| Weebly | `window._W`; `cdn2.editmysite.com`, `cdn11.editmysite.com`; body classes `wsite-…`. (buchner, huntington) | **Yes, in raw:** `<form enctype="multipart/form-data" action="//www.weebly.com/weebly/apps/formSubmit.php">` (buchner). The site search, `<form id="wsite-header-search-form">` (huntington), also passes `no_web_form` today. | None seen. | — |
| Square Online | `<meta name="generator" content="Square Online">`; `window.__BOOTSTRAP_STATE__ = {…}`; `cdn3.editmysite.com`. (tonys) | No: raw visible text is 0 characters, so the audit says `site_not_readable`. The page content is JSON in `__BOOTSTRAP_STATE__`, which also holds template placeholders such as `"(555) 555-5555"` and `"hi@mystore.com"`, so reading it as content is unsafe. | A "Book now" button whose config sits in `__BOOTSTRAP_STATE__` as `"squareAppointment":"<id>"`. | Everything visible. |
| BigCommerce (beautyfix, found while looking for GHL) | `cdn11.bigcommerce.com`, `checkout-sdk.bigcommerce.com`. | Search, newsletter and login `<form>`s in raw. The real contact form is a GHL iframe `api.leadconnectorhq.com/widget/form/<id>` on /contact-us. | A Zenoti link `beautyfixmedspa.zenoti.com/webstoreNew/services`. | The iframe's fields. |

## 2. Widgets: hosts, paths, sources and raw visibility

"Observed" sites come from urlscan.io public scans, which record the requests a browser made. Each listed site's raw page was then read by us. "Raw: tag" means a script, iframe or link tag in the raw HTML names the host. "Raw: inline" means the URL is only inside inline script text, so a reader that skips inline scripts misses it. "Raw: absent" means another script (a tag manager or a builder app) added it, so only a request list shows it. urlscan result URLs are in `_widgets\observe.json`. A `<link rel="preconnect">` or `dns-prefetch` alone was not counted as proof. Most urlscan sites are not US small businesses; they show the code, not the market.

| Widget | Kind | Host and path that prove it | Source | Raw HTML shows it? |
|---|---|---|---|---|
| GHL calendar | booking | iframe or link `https://api.leadconnectorhq.com/widget/booking/<id>` (also `/widget/bookings/<slug>`, `/widget/group/<id>`), on any white-label host | Default link format in HighLevel's own ideas board: https://ideas.gohighlevel.com/scheduling-calendar/p/custom-calendar-link. The help article https://help.gohighlevel.com/en/support/solutions/articles/48000982201 shows no code. Observed: trifecta (white-label `widget.trifectacreditsolutions.com/widget/bookings/…`, inline script only). | Tag when embedded as an iframe (unverified on a 2nd site); inline-only on trifecta. A native calendar shows only as `__NUXT_DATA__` data (section 1). |
| GHL form / survey | form | `<iframe src="https://api.leadconnectorhq.com/widget/form/<id>">` or `/widget/survey/<id>`, plus `link.msgsndr.com/js/form_embed.js`; white-label hosts too | Observed: wildcatscheer.com, watersedgeconstructionpa.com/contact-us, shbacapital.com (survey), beautyfixmedspa.com, ciscofamilyinsurance.com (`secure.shoppingforquotes.com/widget/form/…`) | **Tag.** Today only its host is kept, so no `/widget/form/` path match. |
| GHL chat | chat | `<script src="https://widgets.leadconnectorhq.com/loader.js" data-resources-url="https://widgets.leadconnectorhq.com/chat-widget/loader.js" data-widget-id="…">`; `beta.leadconnectorhq.com/chat-widget/…` on skinney | fingerprints.ts source (help.gohighlevel.com article 48001191051). Observed: pattyinsurance.com, democonseil.site (tag); cespedeslawfirm.com, prestigiousplumbingservice.com (escaped in `__NUXT_DATA__`) | Tag on non-GHL sites. **Inline JSON only** on GHL-built sites. |
| Housecall Pro | booking | `<script src="https://online-booking.housecallpro.com/script.js?token=…&orgName=…">` | Vendor page shows no code (fingerprints.ts note, 2026-10-22; https://www.housecallpro.com/resources/how-to-get-customers-to-book-online/). Observed on 1 site only: magicmechanical.com. **A 2nd site was not found** (the others were a reviews iframe or a plain link). | Tag. |
| Jobber | booking/request | links `https://clienthub.getjobber.com/…` | Vendor article (https://help.getjobber.com/hc/en-us/articles/360026249434) describes an HTML embed; the code was not shown to us. Observed: promer.ca, ppslimited.je (links) | Tag (link). The embed script is **unverified**. |
| ServiceTitan | booking | `<script id="se-widget-embed" data-api-key data-schedulerid src="https://embed.scheduler.servicetitan.com/scheduler-v1.js">` | fingerprints.ts source (help.servicetitan.com scheduler install guide). Observed: bestpricehotwater.com.au (tag), benjaminfranklinplumbing.com/delaware (inline) | Tag or inline. |
| Calendly | booking | `assets.calendly.com/assets/external/widget.js`; `<div class="calendly-inline-widget" data-url="https://calendly.com/<user>/<event>">` | fingerprints.ts source (developer.calendly.com embedding). Observed: autoscaleflow.com, calendarinvite.io, skinneymedspa.com | Tag; the `data-url` is an attribute, not a link. |
| Acuity / Squarespace Scheduling | booking | `embed.acuityscheduling.com/js/embed.js`; `<name>.as.me/schedule/…`; `<name>.acuityscheduling.com/schedule.php` | fingerprints.ts source (developers.acuityscheduling.com embedding). Observed: wellcarriedmovement.com, trgrd.org (script), pickupnatural.co.uk (`.as.me` link) | Tag. `.as.me` is not in today's fingerprint. |
| Square Appointments | booking | link `https://app.squareup.com/appointments/book/<id>/<location>/start`; Square Online `"squareAppointment":"<id>"` | Observed: radiancebeautyinc.com (link), tonys-plumbing-llc.square.site (bootstrap JSON); recoveryden.com and smallmoves.pro had it absent from raw. Vendor doc not read. | Tag (link) or **absent**. |
| Vagaro | booking | `<script src="https://www.vagaro.com/resources/WidgetEmbeddedLoader/<id>">` → iframe `www.vagaro.com/Users/BusinessWidget.aspx` | Vendor page shows no code (fingerprints.ts note). Observed: aleamedspa.com/appointments (tag); calmarize.com absent | Tag or **absent**. |
| Boulevard | booking | inline loader for `https://static.joinboulevard.com/injector.min.js`; links or iframe `https://www.joinblvd.com/b/<slug>/widget` | Vendor page shows no code (fingerprints.ts note). Observed: minimaleskin.com (inline), skinneymedspa.com, flawlessskincenter.com (links) | Inline or tag (link). |
| Mindbody | booking | links `https://clients.mindbodyonline.com/classic/ws?studioid=…`; `<script id="healcode-js" src="https://widgets.healcode.com/javascripts/healcode.js">`; `brandedweb.mindbodyonline.com` is loaded by script | Vendor page shows no code (fingerprints.ts note). Observed: ribbitwellness.com, sage-sound.com (links), revolutionpersonaltraining.com.au (healcode) | Tag (link or healcode). |
| Zenoti | booking | links `https://<name>.zenoti.com/webstoreNew/…`, or the business's own booking subdomain (tribeca: `booking.ayaskin.com` → zenoti) | Vendor page shows no code (fingerprints.ts note). Observed: livinzmedspa.com, beautyfixmedspa.com (links), tribecamedspa.com (custom-domain link) | Tag (link). A custom domain hides it unless the link text says "book". |
| Fresha | booking | Only Fresha-hosted sites seen (`images.fresha.com/freshasite/…`); no embed on a business's own site | Observed: poshpoutsboutique.com, vitalrestore.net | **Unverified** for an embed on a business's own site. |
| Setmore | booking | `<script id="setmore_script" src="https://my.setmore.com/webapp/js/src/others/setmore_iframe.js">`; link `https://booking.setmore.com/scheduleappointment/<id>` | Observed: watermelontees.com.au, global-fosimmigrationservices.ca (script), just-bea.co.uk (link) | Tag. |
| SimplyBook.me | booking | `<script src="https://widget.simplybook.me/v2/widget/widget.js">` | Observed: designer-diamonds.de (tag); worldofdarts.ch absent; pretechome.nl (CSS only) | Tag or **absent**. |
| Podium | chat/text | inline loader `…(window,document,"https://connect.podium.com/widget.js","<token>")`, or `<script id="podium-widget" src="https://connect.podium.com/widget.js#ORG_TOKEN=…">` | Podium's own WordPress plugin readme (https://cdn.jsdelivr.net/wp/podium/trunk/README.md) says to paste "your unique Podium code"; no code shown. Observed: phillipselectricinc.com, modernurgentcare.com (inline), 1clickdetailing.com.au (escaped tag) | **Mostly inline.** |
| Birdeye | chat or reviews | `<script src="https://birdeye.com/embed/v7/<id>/<n>/<n>">` (`getbirdeye.com.au` in AU) | Observed: icodeschool.com, spookywoods.com | Tag, but the URL does **not say whether it is webchat or a reviews widget**: unclear. |
| Tidio | chat | `<script src="//code.tidio.co/<key>.js">` | fingerprints.ts source (developers.tidio.com). Observed: rtacabinetstore.com, blackforestsupplements.com | Tag. |
| Intercom | chat | `https://widget.intercom.io/widget/<app_id>`, then `js.intercomcdn.com` | Vendor doc: https://developers.intercom.com/installing-intercom/web/installation (the snippet sets `s.src='https://widget.intercom.io/widget/' + APP_ID`). Observed: tryhackme.com, streak.com (inline); minimaleskin.com (absent: requests only, no launcher drawn) | **Inline** (the snippet builds the URL) or absent. |
| Drift | chat | inline `o.src = "https://js.driftt.com/include/" + n + "/" + t + ".js"` | The vendor doc URL redirects to Salesloft (not read). Observed: recvue.com, sarver.cc (inline) | **Inline only.** The literal `js.driftt.com/include/` appears. |
| LiveChat | chat | `cdn.livechatinc.com/tracking.js` | fingerprints.ts source (livechat.com help). Our urlscan sample gave no clean small-business example. | Unverified in our sample. |
| tawk.to | chat | `<script src="https://embed.tawk.to/<propertyId>/<widgetId>">` (also `/widget-script/<id>/<id>`) | The vendor page (https://help.tawk.to/article/adding-a-widget-to-your-website) shows the code only in a screenshot. Observed: vintagebohobags.com (tag) | Tag; often inline (the snippet sets `s1.src`; unverified on a 2nd site). |
| Zendesk | chat | `<script id="ze-snippet" src="https://static.zdassets.com/ekr/snippet.js?key=…">`; legacy `$zopim` | Search summary of Zendesk's developer doc https://developer.zendesk.com/documentation/classic-sdks/web-widget/quickstart-tutorials/web-widget-javascript-apis (not opened by us). Observed: eyemartexpress.com, 6ixice.com (inline) | Inline or tag. |
| HubSpot chat | chat | Needs the tracking code `js.hs-scripts.com/<hubid>.js`; the chat itself loads `js.usemessages.com` | HubSpot says the tracking code must be installed for a chatflow to show, and other settings can still hide it: https://knowledge.hubspot.com/chatflows/chat-widget-is-not-appearing-on-your-pages (search summary). Observed: datarails.com (prefetch only), federalaccess.cl (absent) | **No.** The tracking code proves HubSpot, not chat: "couldn't confirm". |
| Smith.ai | chat | inline `window.SMITH…`, `script.src="https://app.smith.ai/chat/widget-latest.js"` | Observed: oliverbellgroup.com, immigrationcan.com (inline) | **Inline only.** |
| Ruby | chat | inline `t.src="https://chatwidget.ruby.com/"+key` | Observed: excelcosafety.com, timos.com, munzroofing.com (inline) | **Inline only.** |
| HubSpot forms | form | `<script src="//js.hsforms.net/forms/embed/v2.js">` + `hbspt.forms.create({portalId, formId})` | Vendor doc: https://developers.hubspot.com/docs/cms/building-blocks/forms. Observed: data2logistics.com (tag); tryhackme.com absent | Tag or absent. |
| Jotform | form | `<script src="https://form.jotform.com/jsform/<id>">`, or `<iframe id="JotFormIFrame-<id>" src="https://form.jotform.com/<id>">` | The vendor page (https://www.jotform.com/help/34-embedding-a-form-to-a-web-page/) shows no code. Observed: atlastoyota.com/contact (script), advanced-automationinc.com (iframe); intradi.com absent | Tag or absent. |
| Typeform | form | `<script src="//embed.typeform.com/next/embed.js">` + `<div data-tf-widget="<id>">`; links `form.typeform.com/to/<id>` | Vendor doc: https://www.typeform.com/developers/embed/vanilla/. Observed: vpt-service.info, granicus.com | Tag. |
| Wufoo | form | links or iframes `https://<sub>.wufoo.com/forms/<hash>` | Observed: mettledevelopments.com.au, ctres.mx | Tag. |
| Formstack | form | `<script src="https://<sub>.formstack.com/forms/js.php/<name>">` | Observed: igaoatley.com.au, azcardinals.com | Tag. |
| Cognito Forms | form | `<script src="https://www.cognitoforms.com/f/seamless.js" data-key data-form>`; `<iframe src="https://www.cognitoforms.com/f/<key>/<id>">`; `<script src="https://services.cognitoforms.com/s/<key>">` + `Cognito.load("forms",…)` | Observed: rainbowbridgepetfunerals.co.uk (seamless), garrettrussellinsurance.com (iframe), goodcircleinsurance.com (services script) | Tag. |
| Thryv LiveSite (found on ksk) | booking + contact + more | `<script src='//mpactions.superpages.com/actionthru/js/dxmscript.min.js'>` → `go.thryv.com/site/<id>/action/<id>`, `www.vcita.com/widgets/active_engage/…` | Observed on 1 site: kskinsuranceco.com | Tag (script). Which actions it offers shows only after scripts. |
| Wix Chat | chat | viewer-model JSON `"appDefinitionName":"Wix Chat"`, `engage.wixapps.net/chat-widget-server/renderChatWidget/index` | Observed: plumbgurus.com, rjmedspa.com | **Inline JSON only.** |

## 3. Per-site baseline (current verdict vs truth)

Cell key:

| Mark | Meaning |
|---|---|
| T | Raised by today's code, and a true gap |
| **F** | Raised, and a false gap |
| ? | Raised, unclear |
| · | Not raised (truth: present) |
| p | Not raised, but the rendered page lacks it (a "false pass", see the notes) |
| n | Not judged: today's code returned `site_not_readable`; the rendered page lacks it |
| n+ | Not judged: the rendered page has it |

| site (domain) | builder | business | pages | no_web_form | no_online_booking | no_chat_or_text | phone_not_on_site | no_privacy_policy | no_social_links | no_local_data | no_prices_shown | no_financing_shown | no_membership_shown | false gaps |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| trifecta (trifectacreditsolutions.com) | GoHighLevel | credit/funding | 3 | **F** | **F** | T | · | · | · | · | · | · | T | 2 |
| prestigious (prestigiousplumbingservice.com) | GoHighLevel | plumbing | 4 | **F** | T | **F** | · | T | T | T | · | T | T | 2 |
| cisco (ciscofamilyinsurance.com) | GoHighLevel | insurance | 1 | **F** | T | T | · | · | · | T | T | T | T | 1 |
| beautyfix (beautyfixmedspa.com) | BigCommerce + GHL form | med spa | 5 | · | · | · | · | · | · | T | · | · | · | 0 |
| plumbgurus (plumbgurus.com) | Wix | plumbing | 1 | · | T | **F** | · | T | · | · | T | T | T | 1 |
| rjmedspa (rjmedspa.com) | Wix | med spa | 5 | · | · | **F** | · | T | T | T | · | T | p | 1 |
| westonmock (westonmockagency.com) | Wix | insurance | 3 | · | T | T | · | T | · | T | T | T | T | 0 |
| alea (aleamedspa.com) | Squarespace | med spa | 5 | · | · | T | · | T | · | T | · | T | T | 0 |
| minimale (minimaleskin.com) | Squarespace | med spa | 3 | p | · | ? | T | · | · | T | T | T | T | 0 |
| goodcircle (goodcircleinsurance.com) | Squarespace | insurance | 4 | **F** | · | T | · | T | · | T | T | T | T | 1 |
| skinney (skinneymedspa.com) | WordPress + Elementor | med spa | 5 | · | · | · | · | · | · | T | · | · | · | 0 |
| tribeca (tribecamedspa.com) | WordPress + Divi | med spa | 4 | p | · | T | · | · | · | T | · | T | T | 0 |
| cosmo (cosmoins.com) | WordPress + Elementor + CF7 | insurance | 4 | · | · | T | · | T | · | T | · | T | · | 0 |
| willow (willowmedspa.com) | Webflow | med spa | 5 | · | · | T | · | · | · | T | · | T | T | 0 |
| rockplumbing (rock-plumbing.com) | Webflow | plumbing | 4 | · | T | T | · | T | · | T | · | T | T | 0 |
| schrock (schrockroof.com) | Duda | roofing | 5 | · | · | T | · | · | · | · | T | p | p | 0 |
| ksk (kskinsuranceco.com) | Duda | insurance | 3 | ? | **F** | T | · | · | · | T | T | T | T | 1 |
| coldmountain (coldmountaininsurance.com) | GoDaddy | insurance | 3 | · | · | T | · | · | · | T | · | T | T | 0 |
| highend (highendroofinginc.com) | GoDaddy | roofing | 1 | · | T | T | · | · | · | T | T | · | T | 0 |
| flawless (flawlessskincenter.com) | Shopify | med spa | 4 | · | · | T | · | · | · | T | · | · | T | 0 |
| buchner (billbuchnerplumbing.com) | Weebly | plumbing | 1 | · | T | T | · | T | T | T | T | T | T | 0 |
| huntington (huntingtoninsurancegroup.com) | Weebly | insurance | 4 | p | T | T | · | T | · | T | T | T | T | 0 |
| tonys (tonys-plumbing-llc.square.site) | Square Online | plumbing | 1 | n | n+ | n | n+ | n | n+ | n | n+ | n | n | 0 |

**Totals:** 23 sites, 78 pages read.

| | Count |
|---|---|
| Lacks raised today | 111 |
| True gaps | 100 |
| **False gaps** | **9**, on 7 sites |
| Unclear | 2 |

| Lack | Raised | False | Unclear |
|---|---|---|---|
| no_web_form | 5 | **4** | 1 |
| no_online_booking | 10 | **2** | 0 |
| no_chat_or_text | 20 | **3** | 1 |
| phone_not_on_site | 1 | 0 | 0 |
| no_privacy_policy | 10 | 0 | 0 |
| no_social_links | 3 | 0 | 0 |
| no_local_data | 19 | 0 | 0 |
| no_prices_shown | 10 | 0 | 0 |
| no_financing_shown | 16 | 0 | 0 |
| no_membership_shown | 17 | 0 | 0 |

So every false gap is a form, booking or chat lack. The site-builder (GHL, Wix, Squarespace, Duda) is the cause in each.

**The 9 false gaps, checked by hand:**

| Site | Lack | What the rendered page shows | What the raw HTML holds |
|---|---|---|---|
| trifecta | no_web_form | /contact-us/ has a First name / Last name / Phone / Email form; the home page has an estimator that asks for name, phone and email | GHL form-builder markup and `data-q`/`data-required` inputs, with no `<form>` |
| trifecta | no_online_booking | /contact-us/ and /who-we-are/ show a "Credit Consultation 30 min" calendar | `"c-calendar"` and `"calendarId"` in `__NUXT_DATA__`; the home page's "Book my call now" link is built from an inline-script `widget/bookings/` URL |
| prestigious | no_web_form | A GHL form on every page | `hl_form-builder` markup |
| prestigious | no_chat_or_text | A `<chat-widget>` on every page | The loader appears only escaped inside `__NUXT_DATA__` |
| cisco | no_web_form | A form in the home-page frame | `<iframe src="https://secure.shoppingforquotes.com/widget/form/kTqXjZCHIMll9SpPvPMX">` |
| plumbgurus, rjmedspa | no_chat_or_text | A Wix Chat iframe from `engage.wixapps.net` | The Wix Chat app only in the viewer-model JSON |
| goodcircle | no_web_form | A form on /contact (Name, Email, Subject, Message) | A Squarespace form block (`sqs-form-block-context` JSON); a Cognito form script on /business-health-insurance |
| ksk | no_online_booking | A Thryv LiveSite menu with a "Schedule Now" action | Only the LiveSite script host `mpactions.superpages.com` |

**The 2 unclear cells:**
- **minimale, no_chat_or_text.** Intercom loaded (requests to `widget.intercom.io/widget/s3ofqvqv` and `api-iam.intercom.io/messenger/web/launcher_settings`), but no launcher was drawn, and it is not in the raw HTML. It loaded right after the Boulevard booking injector, so it may be Boulevard's messenger and not the spa's.
- **ksk, no_web_form.** The LiveSite "We'd love to hear from you" contact action opens a form only on a click. Not clicked, so unverified.

**Three cells overruled by hand:**
- goodcircle's prices are a true gap. The only "$" in its visible text is a promo banner ("…enter to win $100 Gas Card!"), not a price.
- minimale chat and ksk form are set to unclear, as above.

**Trifecta specifically.** Of its three reported false gaps, 2 are confirmed: form and booking.
- no_chat_or_text measured as a **true gap**.
- No chat code is in the raw HTML or the `__NUXT_DATA__` of home, /contact-us/ or /who-we-are/.
- No chat request appeared in the rendered loads: desktop with our agent string, desktop with a Chrome agent string and a 26 s wait after scroll and click, or a Pixel 7 phone.
- If Renan sees a chat on the site, it is on a page not read, or it opens from something we did not click.

**Six "false passes"** (out of scope here, noted for the spec): today's code finds the thing, but the rendered page shows none.
- Three sites' only `<form>` is a newsletter box or a site search: minimale (newsletter), tribeca (Divi search), huntington (Weebly search). Today any `<form>` passes `no_web_form`.
- rjmedspa membership and schrock financing/membership: the words are in raw text that the browser did not show (a hidden menu or a collapsed section; not checked further).

**Square Online (tonys).** Raw visible text is 0 characters, so today's code returns `site_not_readable` and judges nothing. The audit's "couldn't confirm" works as designed there, but it hides 6 true gaps the rendered page shows.

## 4. Patterns that remove each false gap without running scripts

Each pattern was run on the same saved raw pages (throwaway `patterns.mjs`).

| Pattern | Raw-HTML test | Fixes | Fired on (raw pages) |
|---|---|---|---|
| **P1** Fields outside a `<form>` | After removing `<template>`, `<noscript>`, `<script>`, `<style>` and `<form>…</form>`: 2+ `<input>` of type text, email or tel, at least one email or tel, or any `<textarea>` | trifecta form, prestigious form | trifecta /contact-us/; prestigious all 4; flawless (already had a form). It did not fire on trifecta's home estimator. |
| **P2** GHL form-builder markup | `data-ghl-form-element="form"` or class `hl_form-builder` | trifecta form, prestigious form | trifecta /contact-us/, prestigious all 4 |
| **P3** GHL widget paths on any host (white-label too) | Any URL in an attribute **or inline script/JSON** (unescape `\u002F` and `\/` first) whose path is `/widget/(form\|survey\|quiz)/<id>` → form; `/widget/(booking\|bookings\|group\|appointment)/<id>` → booking. Needs the iframe `src` path, which `parsePage` drops today. | cisco form; trifecta booking (home inline config) | cisco home; trifecta home; beautyfix /contact-us/ and /weight-loss/ |
| **P4** GHL native calendar | `<script id="__NUXT_DATA__">` that contains `"calendarId"` or `"c-calendar"` → booking | trifecta booking | trifecta /contact-us/ and /who-we-are/; both show the calendar when rendered |
| **P5** Chat code in page code | Search inline script text and JSON blocks (unescaped) for the chat loaders in section 2: `widgets.leadconnectorhq.com/loader.js`, `"appDefinitionName":"Wix Chat"` / `engage.wixapps.net/chat-widget-server`, `connect.podium.com/widget.js`, `widget.intercom.io/widget`, `js.driftt.com/include`, `static.zdassets.com/ekr/snippet.js`, `embed.tawk.to/`, `code.tidio.co/`, `app.smith.ai/chat`, `chatwidget.ruby.com`, `chat.housecallpro.com` | prestigious chat; plumbgurus chat; rjmedspa chat | prestigious all 4, plumbgurus home, rjmedspa all 5 |
| **P6** Squarespace form block | `class="sqs-form-block-context"` JSON, or a `sqs-block-form` block | goodcircle form | goodcircle /contact; alea /appointments (already had a form) |
| **P7** More vendor fingerprints (section 2 hosts) | Form hosts: Cognito, HubSpot forms, Jotform, Typeform, Wufoo, Formstack, Fillout. Booking hosts: Thryv LiveSite `mpactions.superpages.com`, Vagaro loader, Boulevard injector or `joinblvd.com/b/`, `.zenoti.com/webstoreNew`, Housecall Pro, Jobber client hub, Setmore, SimplyBook, Mindbody/healcode, Square Appointments, ServiceTitan, `.as.me` | goodcircle form (Cognito, also P6); ksk booking (LiveSite: say "couldn't confirm", since the script does not show which actions are on) | goodcircle /business-health-insurance; ksk all 3; minimale, skinney, flawless, beautyfix, tonys (all already had booking) |
| **P8** Use the speed test's request list (wire `request_hosts` into `detect`, `server.ts:155`) | Host fingerprints on the home page's request list | prestigious chat (existing GHL fingerprint); with P7/P5 hosts added, plumbgurus and rjmedspa chat (`engage.wixapps.net`) and ksk (`mpactions.superpages.com`, `www.vcita.com`). Not cisco: speed.ts keeps hosts, not the `/widget/form/` path. | From our render's home-page request lists. Google's own run was not made (no key used), so the PSI list is **unverified**. |

**Result on the 23 sites:** the raw-only patterns P1–P7 remove **all 9 false gaps**.
- **No pattern fired on a page whose rendered check found the thing missing.** Every extra hit was on a site that already had the item.
- **The 2 unclear cells** become "couldn't confirm" under P7 for ksk (LiveSite present, its actions unknown). For minimale, the only trace is the request list (P8); a chat host seen only in requests, with no launcher, should read "couldn't confirm", not "chat seen".

**Rules each pattern needs, kept from the current design:**
- **P5 and P7 prove a tool is set up, not that it shows on the page.** Wix Chat and HubSpot can be installed and hidden. So a hit should drop the lack or say "couldn't confirm". It should not claim the visitor sees it.
- **Today's fingerprint rule** (`fingerprints.ts`: an entry needs the vendor's own install or embed page) excludes Podium, Boulevard, Vagaro, Zenoti, Mindbody, Jotform and others. Their vendor pages show no code. Using "observed on two public sites" as the source is **a decision for Renan**.
- **P1 can over-count** a login or quote calculator with an email field. On these 23 sites it did not.

## 5. What still cannot be seen without scripts, and what the request list catches

| Not visible in raw HTML | Seen on | Would the speed test's home-page request list catch it? |
|---|---|---|
| A widget added by a tag manager or a builder app (not named anywhere in raw) | Square Appointments (recoveryden.com, smallmoves.pro), Vagaro (calmarize.com), SimplyBook (worldofdarts.ch), Drift (todyl.com), HubSpot forms (tryhackme.com), Jotform (intradi.com), Intercom (minimaleskin.com) | Yes, if it loads on the home page within the test's load window. Only for hosts that have a fingerprint. Not for a widget on an inner page. |
| GHL native calendar UI (raw has data only; P4 reads the data) | trifecta /contact-us/, /who-we-are/ | No, on trifecta: the calendar is not on the home page. The request is `backend.leadconnectorhq.com/calendars/<id>/free-slots`, a shared GHL host that also serves forms and stats, so only the path proves a calendar, and speed.ts drops paths. |
| A white-label GHL form or booking host | cisco (`secure.shoppingforquotes.com`), trifecta (`widget.trifectacreditsolutions.com`) | No: only the path `/widget/form/` or `/widget/bookings/` proves it, and speed.ts keeps hostnames. (P3 reads it in raw.) |
| A booking link built by a script from inline config | trifecta home ("Book my call now" appears only after the estimator) | No: it is not a request. (P3 reads the inline URL.) |
| What a multi-action widget offers (Thryv LiveSite schedule/contact actions) | ksk | Partly: hosts `mpactions.superpages.com` and `www.vcita.com` show that the widget loads, not which actions. |
| Whether an installed chat is actually shown | minimale (Intercom requests, no launcher); HubSpot (tracking code without chat) | No: requests show loading, not display. Only a screenshot or DOM check shows it (the speed test's final screenshot is mobile, home page only, and taken before any click). |
| A form or chat that opens only on a click (lightbox, chat-to-form) | ksk contact action | No. |
| A whole site built by scripts | tonys (Square Online, 0 visible characters) | Partly: hosts only. The content stays unreadable without scripts, so `site_not_readable` stays the honest answer. |
| Text a browser hides (accordions, menus) | rjmedspa membership; schrock financing/membership (false passes) | n/a: the opposite problem (raw sees more than the visitor). |

## 6. Google PageSpeed Insights API: quota and limits

**Official pages read on 2026-11-06. None gives a numeric quota:**

| Page | What it says |
|---|---|
| https://developers.google.com/speed/docs/insights/v5/get-started | How to get a key and append `key=yourAPIKey`. It links the Credentials page (https://console.cloud.google.com/apis/credentials). No quota, rate or limit. |
| https://developers.google.com/speed/docs/insights/v5/about | No quota. |
| https://developers.google.com/speed/docs/insights/faq | Only: "If you are encountering a captcha when using the API, it may be due to the fact that you are using a shared API key." |
| https://developers.google.com/speed/docs/insights/rest/v5/pagespeedapi/runpagespeed | Parameters `url` (required), `category` (ACCESSIBILITY, BEST_PRACTICES, PERFORMANCE, SEO), `strategy` (DESKTOP default, MOBILE), `locale`, `utm_campaign`, `utm_source`, `captchaToken`. No quota. |

**Unverified (third-party only):** 25,000 queries per day per project and 400 queries per 100 seconds, per https://unlighthouse.dev/learn-lighthouse/pagespeed-insights-api/rate-limits. Older Stack Overflow answers also cite 25,000 a day. The guides disagree on the per-user and per-minute figures.

**The authoritative number** is on the project's Quotas page for `pagespeedonline.googleapis.com` in the Google Cloud console, which needs Renan's sign-in. This agrees with spec §5.1 and the plan's "For Renan" item 1.

**Limits that matter for section 5:**
- One run tests one URL, and the audit tests only the home page.
- `network-requests` lists every request, but speed.ts keeps only hostnames.
- The run is a Lighthouse mobile load on Google's side, with no clicks. A widget that loads late or on interaction is missed (we saw this behaviour in our own render; Google's load window was not measured here).
