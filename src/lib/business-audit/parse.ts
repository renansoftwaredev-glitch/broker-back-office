// What the audit reads on a page (spec §5.2, §5.4, §5.9, §5.11-5.14): HTML in, plain facts out. Pure, with parse5 (MIT), which builds
// the tree a browser would; nothing on the page is run.
import { parse, type DefaultTreeAdapterTypes as T } from "parse5";

export type ParsedPage = {
  url: string;
  title: string | null;
  description: string | null;
  h1: string[];
  robots_meta: string | null;
  links: { href: string; text: string }[];
  script_hosts: string[];
  iframe_hosts: string[];
  forms: number;
  tel: string[];
  sms: string[];
  mailto: string[]; // Task R6a-4: the address part of each mailto link (before any "?"), as written
  cf_emails: string[]; // Task R6a-4: Cloudflare-protected addresses, still encoded (an email-protection link's fragment, a data-cfemail value)
  text: string;
  json_ld_types: string[];
  local_business: { name: boolean; address: boolean; phone: boolean } | null;
};

const TEXT_MAX = 200 * 1024;
// What a visitor never sees as text.
const HIDDEN = new Set(["head", "script", "style", "noscript", "template"]);
// schema.org LocalBusiness and the subtypes the audit's industries and their neighbours use (https://schema.org/LocalBusiness).
// ponytail: not the whole subtype tree; a rarer subtype reads as no local data, which a person reviews. Upgrade: the full schema.org list.
const LOCAL_TYPES = new Set(["LocalBusiness", "ProfessionalService", "HomeAndConstructionBusiness", "HVACBusiness", "Plumber", "RoofingContractor",
  "GeneralContractor", "Electrician", "HousePainter", "Locksmith", "LegalService", "Attorney", "Notary", "MedicalBusiness", "MedicalClinic", "Dentist",
  "Physician", "Optician", "HealthAndBeautyBusiness", "DaySpa", "BeautySalon", "HairSalon", "NailSalon", "HealthClub", "AutomotiveBusiness",
  "AutoRepair", "FinancialService", "InsuranceAgency", "RealEstateAgent", "FoodEstablishment", "Restaurant", "Store", "EmergencyService"]);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const attr = (el: T.Element, name: string): string | null => el.attrs.find((a) => a.name === name)?.value ?? null;
const isElement = (node: T.Node): node is T.Element => "tagName" in node;
const children = (node: T.Node): T.ChildNode[] => ("childNodes" in node ? node.childNodes : []);

// The text under a node, scripts and styles left out.
function textOf(node: T.Node): string {
  const parts: string[] = [];
  const stack: T.Node[] = [node];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.nodeName === "#text") parts.push((n as T.TextNode).value);
    else if (!(isElement(n) && (n.tagName === "script" || n.tagName === "style"))) stack.push(...[...children(n)].reverse());
  }
  return squash(parts.join(" "));
}

const resolve = (href: string, base: string): URL | null => (URL.canParse(href.trim(), base) ? new URL(href.trim(), base) : null);
const hostOf = (src: string | null, base: string): string | null => {
  const url = src ? resolve(src, base) : null;
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.hostname.toLowerCase() : null;
};
const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// The JSON-LD's top-level nodes and its @graph, in order (not nested values such as an address). Walked with a stack and at most
// JSON_LD_STEPS steps, so a block nested a hundred thousand deep reads as no data instead of overflowing the call stack (review M3).
const JSON_LD_STEPS = 10_000;
function jsonLdNodes(value: unknown): Record<string, unknown>[] {
  const nodes: Record<string, unknown>[] = [];
  const stack: unknown[] = [value];
  for (let steps = 0; stack.length > 0 && steps < JSON_LD_STEPS; steps++) {
    const next = stack.pop();
    if (Array.isArray(next)) {
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
    } else if (typeof next === "object" && next !== null) {
      const node = next as Record<string, unknown>;
      nodes.push(node);
      if (node["@graph"] !== undefined) stack.push(node["@graph"]);
    }
  }
  return nodes;
}
// "https://schema.org/Plumber" is "Plumber" (review M4).
const schemaType = (type: string) => type.trim().replace(/^https?:\/\/(?:www\.)?schema\.org\//i, "");
const typesOf = (node: Record<string, unknown>): string[] => {
  const type = node["@type"];
  return (Array.isArray(type) ? type : [type]).filter((t): t is string => typeof t === "string").map(schemaType);
};
type Local = NonNullable<ParsedPage["local_business"]>;
const whole = (l: Local | null) => Boolean(l?.name && l.address && l.phone);

export function parsePage(url: string, html: string): ParsedPage {
  const page: ParsedPage = {
    url, title: null, description: null, h1: [], robots_meta: null, links: [], script_hosts: [], iframe_hosts: [], forms: 0, tel: [], sms: [], mailto: [],
    cf_emails: [], text: "",
    json_ld_types: [], local_business: null,
  };
  const texts: string[] = [];
  // microdata (review M4): an itemtype of the LocalBusiness family, and the itemprop names on the page
  // ponytail: itemprops are counted page-wide, not only inside that itemscope; upgrade by walking each itemscope's own properties.
  let microLocal = false;
  const props = new Set<string>();
  const scripts = new Set<string>();
  const frames = new Set<string>();
  const stack: { node: T.Node; hidden: boolean }[] = [{ node: parse(html), hidden: false }];
  while (stack.length > 0) {
    const { node, hidden } = stack.pop()!;
    if (node.nodeName === "#text") {
      if (!hidden) texts.push((node as T.TextNode).value);
      continue;
    }
    if (isElement(node)) {
      const tag = node.tagName;
      if ((attr(node, "itemtype") ?? "").split(/\s+/).some((t) => LOCAL_TYPES.has(schemaType(t)))) microLocal = true;
      for (const prop of (attr(node, "itemprop") ?? "").split(/\s+/)) if (prop) props.add(prop);
      const cfemail = attr(node, "data-cfemail");
      if (cfemail) page.cf_emails.push(cfemail);
      if (tag === "title" && page.title === null) page.title = textOf(node) || null;
      else if (tag === "meta") {
        const name = attr(node, "name")?.toLowerCase();
        if (name === "description" && page.description === null) page.description = squash(attr(node, "content") ?? "") || null;
        if (name === "robots" && page.robots_meta === null) page.robots_meta = squash(attr(node, "content") ?? "") || null;
      } else if (tag === "h1") page.h1.push(textOf(node));
      else if (tag === "form") page.forms += 1;
      else if (tag === "iframe") {
        const host = hostOf(attr(node, "src"), url);
        if (host) frames.add(host);
      } else if (tag === "script") {
        const host = hostOf(attr(node, "src"), url);
        if (host) scripts.add(host);
        if (attr(node, "type")?.trim().toLowerCase() === "application/ld+json") {
          let data: unknown = null;
          try {
            data = JSON.parse(children(node).map((c) => (c as T.TextNode).value ?? "").join(""));
          } catch {
            // a broken block is no data
          }
          for (const ld of jsonLdNodes(data)) {
            const types = typesOf(ld);
            page.json_ld_types.push(...types);
            if (!page.local_business && types.some((t) => LOCAL_TYPES.has(t))) {
              page.local_business = { name: Boolean(ld.name), address: Boolean(ld.address), phone: Boolean(ld.telephone) };
            }
          }
        }
      } else if (tag === "a") {
        const target = resolve(attr(node, "href") ?? "", url);
        if (target?.protocol === "tel:") page.tel.push(decoded(target.href.slice("tel:".length)));
        else if (target?.protocol === "sms:") page.sms.push(decoded(target.href.slice("sms:".length).split("?")[0]!));
        else if (target?.protocol === "mailto:") {
          const to = decoded(target.href.slice("mailto:".length).split("?")[0]!);
          if (to) page.mailto.push(to);
        } else if (target && (target.protocol === "https:" || target.protocol === "http:")) {
          if (target.pathname.endsWith("/cdn-cgi/l/email-protection") && target.hash.length > 1) page.cf_emails.push(target.hash.slice(1));
          target.hash = "";
          page.links.push({ href: target.href, text: textOf(node) });
        }
      }
    }
    const hide = hidden || (isElement(node) && HIDDEN.has(node.tagName));
    for (const child of [...children(node)].reverse()) stack.push({ node: child, hidden: hide });
  }
  const micro: Local | null = microLocal ? { name: props.has("name"), address: props.has("address"), phone: props.has("telephone") } : null;
  if (!whole(page.local_business) && (whole(micro) || !page.local_business)) page.local_business = micro;
  page.script_hosts = [...scripts];
  page.iframe_hosts = [...frames];
  page.text = squash(texts.join(" ")).slice(0, TEXT_MAX);
  return page;
}

// The address an audit starts from: http or https only (http is allowed so a missing https can be found), no credentials; the host in
// lower case, no query and no fragment, and "/" when there is no path. A bare host gets https.
export function normaliseAuditUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(withScheme)) return null;
  const url = new URL(withScheme);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password) return null;
  return `${url.protocol}//${url.host}${url.pathname}`;
}

// One site's two names (www. and without) are one site.
export const siteHost = (url: string): string => new URL(url).hostname.replace(/^www\./, "");
