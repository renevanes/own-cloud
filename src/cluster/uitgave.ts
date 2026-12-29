/**
 * Uitgaven van Eigen Cloud: opzoeken in de registry, en nagaan of ze echt zijn.
 *
 * Bij elke uitgave hoort een kenmerk: een korte tekst met het versienummer en de vingerafdruk (digest) van de server en de webserver. De
 * bouwstraat zet daar twee bewijzen bij (scripts/echtheid.mjs), en één daarvan is genoeg:
 *  - de handtekening met de sleutel van Eigen Cloud, dezelfde als van de Android-app. De openbare helft staat hieronder in SLEUTELS;
 *  - het pasje van GitHub: GitHub zelf verklaart dat de tekst op main van deze repository gemaakt is.
 * Twee, omdat een server die geen enkele versie meer vertrouwt zichzelf niet kan herstellen. Raakt de sleutel kwijt of moet hij vervangen
 * worden, dan zet je de nieuwe in SLEUTELS: servers nemen die uitgave aan op het pasje, en kennen daarna de nieuwe sleutel. Valt het pasje
 * weg, dan is de sleutel genoeg. Klopt geen van beide, dan kan de eigenaar in de app één versie toch toelaten (`echt_toch` in updates.ts).
 *
 * Een cloud met een eigen bouw (een andere registry) ondertekenen wij niet; daar verandert niets.
 * Los van updates.ts, omdat ook de console en de Dienst dit gebruiken. Uitleg: TRUST.md, "Is een versie echt?".
 */
import crypto from "node:crypto";
import { keurUitgavePas, type Repo } from "../onderhoud/githubpas.js";
import { request } from "../verkeer.js";
import { parseRef } from "./rustig.js";
import { DRINGEND_LABEL, TERUG_LABEL } from "./vorige.js";

/** De openbare helft van een sleutel waarmee uitgaven ondertekend zijn. test/echtheid.test.ts vergelijkt hem met android/signing/eigen/certificaat.pem. */
export interface Sleutel { n: string; e: string }
export const SLEUTELS: Sleutel[] = [
  { e: "AQAB", n: "89wzA0aL3yijW3ODwxUhTA-H8MfpHA-zicyEl4PRE2Uv7CrhjGPjuErXyW0q0jyYmYi3kITxuUoGHeciid8bDxV1KyTCx8j8eR2-jOmWqgfqAyCh65okOwAOsmLislF0rDaf-RL86C8zmXHTUAHHfID1YyMJCycaGAupWC4nFsFbN_TfAyiW-bGGfBrJd0c92Ijs-6WHjMCKhgPj-dyoZnF0aQsJg6iSrYH4ZhSVPX0bRCg89bxSyZpme0XVblS2Ub6D45MhLMcRM4QD-FyDxml7clxjENOHnzF5iN7Vx7FHc9xl2mjsd74Gia-jLJltNV2dO-1nAo6ZcCGaNk9ocR2raekmcPdQgzwfCS7zt4Km3h_LVVATeyLlyq1CNf538dOWMST01D3MAHPeJb9VTbE_lNFtkCzqDlnZ9LQ5Dx0LUvaMaBBgvcbp3Si7d87H7zIRKQsHvqzCHJJ5iMq5B7iJuflAGWxnh9gwwntVf66eCLaycnNPAK2lWLlSJboADhDN-SrccGLBfU0mFadtRUcpd8rzDdc0sVgverc7bINi5KsFsd6mL1fSL5Ij8NHV_fMjWgCyKOr8_PdUJsYw-k4EpynConbddJvPmOtLxbfVlSIFQ_sqHCs90WY-3_D45y4M2nWiiWRX1erthBEarbtcaTsEyb1Erl1HCFR-82s" },
];
/** Van wie we uitgaven verwachten. `voor`: het begin van de naam in de registry. */
export interface Uitgever { voor: string; server: string; webserver: string; sleutels: Sleutel[]; github: Repo & { bestand: string } }
export const UITGEVERS: Uitgever[] = [
  { voor: "ghcr.io/renevanes/", server: "eigen-cloud", webserver: "eigen-caddy", sleutels: SLEUTELS, github: { repo: "renevanes/own-cloud", id: "1132910077", bestand: ".github/workflows/ci.yml" } },
];

// ───────── Het kenmerk ─────────

/** Wat er in het kenmerk staat, en waarmee het bewezen is. */
export interface Echt { versie: string; commit: string; server: string; webserver: string; /** Wanneer het gemaakt is (ms). */ gemaakt: number; door: "sleutel" | "github"; /** De eerste tekens van de vingerafdruk van de sleutel. */ sleutel?: string }
/** De versie is niet echt, of niet te bewijzen. Iets anders dan een storing: opnieuw proberen helpt niet. */
export class NietEcht extends Error { constructor(tekst: string, /** De versie waar het om ging. */ public versie: string | null = null) { super(tekst); this.name = "NietEcht"; }
  /** Wat er gevonden was, voor wie dat aan de eigenaar laat zien. */ uitgave?: { version: string; image: string; caddyImage?: string | null } }

const VORM = /^eigen-cloud-servers 1\nversie (\d+(?:\.\d+)+)\ncommit ([0-9a-f]{40})\nserver (sha256:[0-9a-f]{64})\nwebserver (sha256:[0-9a-f]{64})\ngemaakt (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\n$/;
const KOP = "nl.eigencloud.echt";
export type Kenmerk = Record<string, string>;
/** Zo heet het kenmerk van een versie in de registry, naast de versie zelf. */
export const echtTag = (versie: string) => `echt-${versie}`;
/** Waar het pasje van GitHub voor gemaakt is: precies deze tekst en niets anders. */
export const doelVan = (tekst: string) => `eigen-cloud-uitgave:${crypto.createHash("sha256").update(tekst).digest("hex")}`;
export const vingerafdruk = (s: Sleutel) => crypto.createHash("sha256").update(Buffer.from(s.n, "base64url")).digest("hex").slice(0, 16);

/** Met welke van onze sleutels deze tekst ondertekend is (handtekening in base64), of niets. */
export const ondertekendMet = (tekst: string, handtekening: string, sleutels = SLEUTELS): Sleutel | undefined => {
  const teken = Buffer.from(handtekening, "base64"); if (!teken.length) return undefined;
  return sleutels.find((s) => crypto.verify("sha256", Buffer.from(tekst), crypto.createPublicKey({ key: { kty: "RSA", ...s }, format: "jwk" }), teken));
};

function leesKenmerk(a: Kenmerk | undefined) {
  const tekst = a?.[KOP] ?? "", m = VORM.exec(tekst);
  if (!m) throw new NietEcht("Het echtheidskenmerk van deze versie is niet te lezen");
  return { tekst, wat: { versie: m[1], commit: m[2], server: m[3], webserver: m[4], gemaakt: Date.parse(m[5]) } };
}
/** Alleen met onze eigen handtekening, dus zonder iemand iets te vragen: zo is een versie ook na te kijken als GitHub er niet is. */
export function keurZonderNet(a: Kenmerk | undefined, u: Uitgever): Echt {
  const { tekst, wat } = leesKenmerk(a), sleutel = ondertekendMet(tekst, a![`${KOP}.handtekening`] ?? "", u.sleutels);
  if (!sleutel) throw new NietEcht("Onze handtekening staat niet onder deze versie", wat.versie);
  return { ...wat, door: "sleutel", sleutel: vingerafdruk(sleutel) };
}
/** Klopt het kenmerk (de annotaties uit de registry)? Gooit NietEcht als geen van de twee bewijzen klopt. */
export async function keurKenmerk(a: Kenmerk | undefined, u: Uitgever): Promise<Echt> {
  const { tekst, wat } = leesKenmerk(a);
  try { return keurZonderNet(a, u); } catch (e) { if (!(e instanceof NietEcht)) throw e; }
  const nee = await keurUitgavePas(a![`${KOP}.github`], { mag: u.github, bestand: u.github.bestand, doel: doelVan(tekst), gemaakt: wat.gemaakt });
  if (nee) throw new NietEcht("Het echtheidskenmerk van deze versie klopt niet");
  return { ...wat, door: "github" };
}

// ───────── De registry ─────────

const ACCEPT = [
  "application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");
type Koppen = Record<string, string | string[] | undefined>;
const kop = (h: Koppen, naam: string) => String(Object.entries(h).find(([k]) => k.toLowerCase() === naam)?.[1] ?? "");
/** Alleen tests zetten er een eigen registry voor in de plaats. */
const basis = (registry: string) => process.env.EIGEN_REGISTRY || `https://${registry}`;

interface Pas { v?: string }
/** Eén vraag aan de registry; de inhoud is nog niet gelezen. */
async function vraag(url: string, accept: string, token: Pas) {
  for (let i = 0; i < 2; i++) {
    let r = await request(url, { headers: { accept, ...(token.v ? { authorization: `Bearer ${token.v}` } : {}) }, headersTimeout: 15_000, bodyTimeout: 15_000 });
    // Blobs staan vaak elders (omleiding); daar geen token meesturen.
    for (let hop = 0; hop < 3 && r.statusCode >= 300 && r.statusCode < 400 && kop(r.headers, "location"); hop++) {
      await r.body.dump();
      r = await request(new URL(kop(r.headers, "location"), url).toString(), { headers: { accept }, headersTimeout: 15_000, bodyTimeout: 15_000 });
    }
    if (r.statusCode === 401) {
      await r.body.dump(); // zonder toegang staat er niets bruikbaars in
      if (token.v) return r;
      // Anoniem token halen volgens WWW-Authenticate (werkt voor openbare pakketten op ghcr.io, Docker Hub, …).
      const h = kop(r.headers, "www-authenticate");
      const realm = /realm="([^"]+)"/.exec(h)?.[1], service = /service="([^"]+)"/.exec(h)?.[1], scope = /scope="([^"]+)"/.exec(h)?.[1];
      if (!realm) return r;
      const t = await request(`${realm}?${new URLSearchParams({ ...(service ? { service } : {}), ...(scope ? { scope } : {}) })}`, { headersTimeout: 15_000 });
      const tj = (await t.body.json().catch(() => ({}))) as { token?: string; access_token?: string };
      token.v = tj.token ?? tj.access_token;
      if (!token.v) return r;
      continue;
    }
    return r;
  }
  throw new Error("registry weigert toegang");
}
async function haal(url: string, accept: string, token: Pas): Promise<{ status: number; headers: Koppen; body: string }> {
  const r = await vraag(url, accept, token);
  return { status: r.statusCode, headers: r.headers, body: r.statusCode === 401 ? "" : await r.body.text() };
}
/** Eén stuk van een image, op zijn vingerafdruk: een manifest (JSON) of een laag. De ontvanger kijkt zelf na of het klopt (programma.ts). */
export async function haalStuk(image: string, soort: "manifests" | "blobs", digest: string) {
  const p = parseRef(image);
  if (!p) throw new Error(`onbekende image-verwijzing ${image}`);
  const r = await vraag(`${basis(p.registry)}/v2/${p.repo}/${soort}/${digest}`, soort === "manifests" ? ACCEPT : "*/*", {});
  if (r.statusCode !== 200) { if (r.statusCode !== 401) await r.body.dump(); throw new Error(`${p.registry} antwoordt ${r.statusCode} voor een deel van ${p.repo}`); }
  return r.body;
}

export interface Gevonden { pinned: string; version: string | null; terug?: string | null; dringend?: string | null; /** Alleen na controle: null bij een eigen bouw. */ echt?: Echt | null }
/** Vaste verwijzing (repo@sha256:…) en versie (label org.opencontainers.image.version) van een tag. Kijkt nog niet of hij echt is. */
export async function zoekImage(ref: string): Promise<Gevonden> {
  const p = parseRef(ref);
  if (!p) throw new Error(`onbekende image-verwijzing ${ref}`);
  const token: Pas = {};
  const base = `${basis(p.registry)}/v2/${p.repo}`;
  const top = await haal(`${base}/manifests/${p.digest ?? p.tag}`, ACCEPT, token);
  if (top.status === 401) throw new Error(`${p.registry} geeft geen toegang tot ${p.repo}. Staat het pakket op openbaar?`);
  if (top.status !== 200) throw Object.assign(new Error(`${p.registry} antwoordt ${top.status} voor ${p.repo}:${p.tag}`), { status: top.status });
  const digest = kop(top.headers, "docker-content-digest");
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error("registry gaf geen digest terug");
  let manifest = JSON.parse(top.body) as { manifests?: { digest: string; platform?: { os: string; architecture: string } }[]; config?: { digest: string } };
  if (manifest.manifests) {
    const pick = manifest.manifests.find((m) => m.platform?.os === "linux" && m.platform?.architecture === "amd64") ?? manifest.manifests.find((m) => m.platform?.os !== "unknown");
    if (!pick) throw new Error("geen bruikbaar platform in het image");
    const sub = await haal(`${base}/manifests/${pick.digest}`, ACCEPT, token);
    manifest = JSON.parse(sub.body);
  }
  let version: string | null = null, terug: string | null = null, dringend: string | null = null;
  if (manifest.config?.digest) {
    const cfg = await haal(`${base}/blobs/${manifest.config.digest}`, "application/json", token);
    try {
      const labels = (JSON.parse(cfg.body) as { config?: { Labels?: Record<string, string> } }).config?.Labels;
      version = labels?.["org.opencontainers.image.version"] ?? null; terug = labels?.[TERUG_LABEL] ?? null; dringend = labels?.[DRINGEND_LABEL] ?? null;
    } catch { /* geen labels */ }
  }
  return { pinned: `${p.registry}/${p.repo}@${digest}`, version, terug, dringend };
}

// ───────── Is hij echt? ─────────

/** Alleen onze eigen twee pakketten: een andere naam in dezelfde map is niet van ons ondertekend. */
export const waar = (ref: string) => {
  const p = parseRef(ref), u = p && UITGEVERS.find((x) => ref.startsWith(x.voor));
  const soort = u && p ? (["server", "webserver"] as const).find((s) => `${p.registry}/${p.repo}` === u.voor + u[s]) : undefined;
  return u && p && soort ? { u, p, soort } : null;
};
/** Ondertekenen wij dit image? Zo niet, dan is het een eigen bouw. */
export const vanOns = (ref: string | null | undefined) => !!ref && !!waar(ref);

/** Wat al goed bevonden is; een versie verandert nooit meer. Een server kijkt elke paar minuten. */
const gezien = new Map<string, Echt>();
export const vergeetEcht = () => gezien.clear();
/** De annotaties van een versie uit de registry, nog niet nagekeken. */
export async function haalKenmerk(u: Uitgever, versie: string): Promise<Kenmerk | undefined> {
  const p = parseRef(u.voor + u.server)!, r = await haal(`${basis(p.registry)}/v2/${p.repo}/manifests/${echtTag(versie)}`, ACCEPT, {});
  if (r.status === 404) throw new NietEcht("Deze versie heeft geen echtheidskenmerk", versie);
  if (r.status !== 200) throw new Error(`${p.registry} antwoordt ${r.status} voor het echtheidskenmerk van versie ${versie}`);
  try { return (JSON.parse(r.body) as { annotations?: Kenmerk }).annotations; } catch { return undefined; /* niet te lezen: dat zegt wie het nakijkt */ }
}
async function haalEcht(u: Uitgever, versie: string): Promise<Echt> {
  const al = gezien.get(u.voor + versie);
  if (al) return al;
  const echt = await keurKenmerk(await haalKenmerk(u, versie), u).catch((e) => { if (e instanceof NietEcht) e.versie = versie; throw e; });
  if (echt.versie !== versie) throw new NietEcht("Het echtheidskenmerk hoort bij een andere versie", versie);
  gezien.set(u.voor + versie, echt);
  if (gezien.size > 50) gezien.delete(gezien.keys().next().value!);
  return echt;
}

/**
 * Hoort dit precies bij deze versie, zoals wij hem uitgaven? `refs` zijn vaste verwijzingen (…@sha256:…). Geeft null bij een eigen bouw en
 * gooit NietEcht als het niet klopt; elke andere fout is een storing en zegt niets over de versie.
 */
export async function keurVersie(versie: string | null, refs: (string | null | undefined)[]): Promise<Echt | null> {
  if (process.env.EIGEN_ECHTHEID === "uit") return null; // alleen in tests: die hebben geen registry
  let uit: Echt | null = null;
  for (const w of refs.map((r) => (r ? waar(r) : null))) {
    if (!w) continue;
    if (!versie) throw new NietEcht("Deze versie heeft geen nummer");
    uit = await haalEcht(w.u, versie);
    if (w.p.digest !== uit[w.soort]) throw new NietEcht("De inhoud van deze versie is niet wat wij uitgaven", versie);
  }
  return uit;
}

/** Zoals `zoekImage`, maar geeft alleen een echte versie terug. Dit gebruiken de console en de Dienst; ook dienst-check.sh roept het zo aan. */
export async function resolveImage(ref: string): Promise<Gevonden> {
  const r = await zoekImage(ref);
  return { ...r, echt: await keurVersie(r.version, [r.pinned]) };
}

const nieuwste = (ref: string) => { const p = parseRef(ref)!; return `${p.registry}/${p.repo}:latest`; };
/**
 * Voor een nieuwe server: precies de versie die er nu is, nagekeken. Een eigen bouw blijft zoals hij was. De webserver volgt uit het kenmerk.
 * Heeft een vaste of rustige versie geen goed kenmerk, bijvoorbeeld omdat hij ouder is dan de kenmerken, dan begint de server met de nieuwste.
 */
export async function vasteImages(image: { ref?: string; caddyRef?: string }): Promise<{ appImage?: string; caddyImage?: string }> {
  if (!vanOns(image.ref) || process.env.EIGEN_ECHTHEID === "uit") return {};
  const app = await resolveImage(image.ref!).catch((e) => { if (e instanceof NietEcht && nieuwste(image.ref!) !== image.ref) return resolveImage(nieuwste(image.ref!)); throw e; });
  const web = vanOns(image.caddyRef) ? parseRef(image.caddyRef!)! : null;
  return { appImage: app.pinned, ...(web ? { caddyImage: `${web.registry}/${web.repo}@${app.echt!.webserver}` } : {}) };
}
