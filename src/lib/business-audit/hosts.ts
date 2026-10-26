// Task R6a-5 fix round 2 (Ruling EN451): the one list of hosts many businesses share: third-party platforms, directories, link pages and
// site builders' own domains. Their pages are never a business's own site: the audit's reader never reads them (spec §2 Out, §3 rule 4;
// reader.ts keeps one exception, a business's own Google Site under sites.google), the finder never keys a business on them (dedupe.ts) nor
// reads one as its site (pipeline.ts), and the seen ledger never stores them. A host matches itself and every subdomain. SITE_BUILDERS are
// the builders whose subdomains are each a business's own site (joes.wixsite.com): only their bare domain is shared. The SQL copies,
// private.shared_hosts() and private.site_builders(), are kept equal through tests/fixtures/outreach/shared-hosts.json
// (tests/unit/outreach/parity.test.ts). Pure.
// ponytail: a fixed list of the common ones; add hosts here, in the fixture and in SQL as runs meet them.

export const SHARED_HOSTS: readonly string[] = [
  "facebook.com", "fb.com", "fb.me", "fb.watch", "m.me", "messenger.com", "instagram.com", "instagr.am", "ig.me", "tiktok.com", "youtube.com",
  "youtu.be", "google.com", "goo.gl", "goo.gle", "g.page", "g.co", "linkedin.com", "twitter.com", "x.com", "pinterest.com", "threads.net",
  "linktr.ee", "yelp.com", "nextdoor.com", "angi.com", "angieslist.com", "homeadvisor.com", "thumbtack.com", "bbb.org", "yellowpages.com",
  "yp.com", "superpages.com", "houzz.com", "porch.com", "manta.com", "mapquest.com", "bark.com", "networx.com", "buildzoom.com",
  "alignable.com", "wix.com", "godaddy.com", "squareup.com",
];

export const SITE_BUILDERS: readonly string[] = [
  "wixsite.com", "godaddysites.com", "business.site", "square.site", "myshopify.com", "github.io", "weebly.com", "wordpress.com",
  "blogspot.com", "webflow.io", "carrd.co", "squarespace.com",
];

const BUILDERS = new Set(SITE_BUILDERS);

/** True for a shared host in any case, with or without a trailing dot or a leading www. (as private.outbound_shared_domain reads it). */
export function isSharedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  return BUILDERS.has(host) || SHARED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
