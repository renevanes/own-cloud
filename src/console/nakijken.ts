/**
 * Je back-ups nakijken van buiten je servers. Je cloud test zijn back-ups zelf ook, elke dag en grondiger. Beheer vraagt het nog eens rechtstreeks aan de
 * aanbieder, met de sleutels uit de kluis op dit toestel. Wat er op een server gebeurt, verandert dus niets aan wat je hier ziet.
 *
 * Niet alles: een cloud heeft al snel honderdduizend bestanden, en dit moet ook op een telefoon met een databundel kunnen. Van elke map bekijkt Beheer een
 * stuk van het begin en een stuk op een willekeurige plek, en daarvan opent het er een paar. Liefst wat pas nog overschreven is, want daar begint het als iemand
 * bestanden onbruikbaar maakt. Is er een kapot, dan zoekt het op vanaf wanneer dat zo is. Van voor dat moment kan je cloud dan verder (verder.ts).
 *
 * Verandert niets in de opslag.
 */
import crypto from "node:crypto";
import { readManifest } from "../cluster/admin.js";
import { keysFor, type ClusterConfig, type Keys } from "../cluster/config.js";
import { BEGIN, beginKlopt, decryptBuffer } from "../cluster/crypto.js";
import { listSnapshots, pad } from "../cluster/keten.js";
import { S3Store, type Staat, type StoreConfig } from "../cluster/stores.js";
import { verwachteHash } from "../cluster/verwijzingen.js";
import { alleenEigenaar } from "./backupsuitdunnen.js";
import { doorgaan } from "./bezig.js";
import { heeftHulp } from "./hulp.js";
import type { AdminConfig } from "./vault.js";

/**
 * Wat er kan opvallen. `stil`: geen antwoord. `leeg`: geen volledige back-up. `oud`: er kwam al een tijd niets bij. `kapot`: iets gaat niet meer open.
 * `gewist`: er is iets weggehaald waar je cloud alleen iets kan toevoegen. `los`: je cloud kan hier zelf nog wissen.
 */
export type Punt = "stil" | "leeg" | "oud" | "kapot" | "gewist" | "los";
/** Hierbij is er iets mis; bij de rest is het goed om te weten. */
const ERNSTIG: Punt[] = ["stil", "leeg", "oud", "kapot", "gewist"];
export interface Plek {
  naam: string; land: string | null; back: boolean; punten: Punt[]; mis: boolean;
  /** Het laatste wat erin kwam en de laatste volledige back-up, volgens de aanbieder. */ nieuwste: number | null; vol: number | null;
  /** Zoveel bestanden zag Beheer; `alles`: meer zijn er niet. */ bekeken: number; alles: boolean;
  geopend: number; kapot: number; gewist: number; /** Vanaf dan is er iets mis. */ sinds: number | null;
  /** Tot dan staat er een back-up die niemand kan weghalen (src/cluster/langslot.ts). */ slot?: number;
}
export interface Uitslag { at: number; plekken: Plek[]; mis: boolean; /** Het vroegste moment waarop er bij een van de plekken iets misging. */ sinds: number | null }

const UUR = 3600e3, DAG = 24 * UUR;
/** Zo vaak kijkt Beheer vanzelf, als je het opent. Was er iets mis, dan na een dag alweer. */
const WEEK = 7 * DAG;
/** Zoveel bestanden per keer uit een map, en zoveel mappen hooguit. */
const BLAD = 300, MAPPEN = 12;
/** Liever kleine bestanden openen: die zijn helemaal te vergelijken, en het scheelt je bundel. */
const KLEIN = 256 * 1024;
const loting = (n: number) => Math.floor(Math.random() * n);
const willekeurig = <T>(l: T[], n: number) => { const uit = [...l]; for (let i = 0; i < Math.min(n, uit.length); i++) { const j = i + loting(uit.length - i); [uit[i], uit[j]] = [uit[j], uit[i]]; } return uit.slice(0, n); };
const opTijd = (l: Staat[]) => [...l].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

/** Een stuk van elke map. Bestanden staan per map onder twee tekens van hun naam of onder een jaartal; ergens beginnen is dan makkelijk. */
export async function greep(s: S3Store, blad = BLAD): Promise<{ bestanden: Staat[]; alles: boolean }> {
  const uit = new Map<string, Staat>(); let alles = true, na = "", i = 0;
  for (; i < MAPPEN; i++) {
    const eerste = (await s.blad("blobs/", na, 1))[0]; if (!eerste) break;
    const m = /^(blobs\/.*?)([0-9a-f]{2}|\d{4})\//.exec(eerste.key), map = m?.[1] ?? eerste.key.slice(0, eerste.key.lastIndexOf("/") + 1), begin = await s.blad(map, "", blad);
    let vol = begin.length < blad / 2; // een bestand kan meer versies hebben, dus precies tellen kan niet
    if (vol && begin.length) vol = !(await s.blad(map, begin.at(-1)!.key, 1)).length;
    for (const b of begin) uit.set(b.key, b);
    if (!vol) {
      alles = false; const jaar = new Date().getUTCFullYear(), plek = m?.[2].length === 4 ? String(+m[2] + loting(jaar - +m[2] + 1)) : loting(256).toString(16).padStart(2, "0");
      for (const b of await s.blad(map, map + plek, blad)) uit.set(b.key, b);
    }
    na = `${map}~`; // komt na alles in deze map
  }
  return { bestanden: [...uit.values()], alles: alles && i < MAPPEN };
}

/** Gaat dit bestand open, en is het wat zijn naam zegt? Null: dat was nu niet te zien, bijvoorbeeld omdat het in het archief staat. */
export async function klopt(s: S3Store, keys: Keys, o: Staat): Promise<boolean | null> {
  const buf = await s.begin(o, BEGIN).catch(() => null), sleutel = o.key.startsWith("blobs/") ? keys.blobs! : keys.db!;
  if (!buf || buf.length < Math.min(o.size, BEGIN)) return null;
  if (buf.length < o.size) return beginKlopt(sleutel, buf);
  try {
    const inhoud = await decryptBuffer(sleutel, buf), p = o.key.slice(6);
    // Van een kleine foto zegt de naam niets over de inhoud.
    const hoort = /^blobs\/(mail\/(raw|attachments)|files|photos\/originals)\//.test(o.key) ? verwachteHash({ p, size: null, hash: null, thumbnail: 0 }) : null;
    return !hoort || crypto.createHash("sha256").update(inhoud).digest("hex") === hoort;
  } catch { return false; }
}

/** `rij` staat op volgorde van tijd en de laatste is kapot: vanaf welke is dat zo? Halveren, dus ook bij duizenden zijn het er maar een paar. */
async function omslag(rij: Staat[], goed: (o: Staat) => Promise<boolean | null>) {
  let a = 0, z = rij.length - 1;
  while (a < z) { const m = (a + z) >> 1; if ((await goed(rij[m])) === false) z = m; else a = m + 1; }
  return rij[z]?.at ?? null;
}

export async function kijkBij(c: ClusterConfig, st: StoreConfig, x: { slaapt: boolean; nu: number; bekend?: number; blad?: number }): Promise<Plek> {
  const p: Plek = { naam: st.name, land: st.country ?? null, back: st.purpose === "backup", punten: [], mis: false, nieuwste: null, vol: null, bekeken: 0, alles: false, geopend: 0, kapot: 0, gewist: 0, sinds: null };
  const s = new S3Store(st), keys = keysFor(c), vast = alleenEigenaar([st]).length > 0, eerder = (at: number | null | undefined) => { if (at) p.sinds = Math.min(p.sinds ?? Infinity, at); };
  try {
    const vol = (await s.blad("db/snapshots/")).filter((o) => !o.weg), nieuwst = (await listSnapshots(s))[0], laatst = vol.find((o) => o.key === nieuwst?.key);
    const wijzigingen = nieuwst ? opTijd((await s.list("db/segments/", `db/segments/${pad(nieuwst.seq)}`)).map((o) => ({ ...o, eerder: 0 }))) : [], { bestanden, alles } = await greep(s, x.blad);
    p.vol = laatst?.at ?? null; p.nieuwste = Math.max(p.vol ?? 0, wijzigingen.at(-1)?.at ?? 0) || null;
    const er = bestanden.filter((o) => !o.weg), weg = opTijd([...bestanden, ...await s.blad("db/snapshots/")].filter((o) => o.weg && (o.at ?? 0) > (x.bekend ?? 0)));
    p.bekeken = er.length; p.alles = alles;

    if (!nieuwst) p.punten.push("leeg");
    else if (!x.slaapt && p.nieuwste) { const elke = c.policy.snapshotEveryHours * UUR; if (x.nu - p.nieuwste > Math.max(2 * DAG, 2 * elke) || x.nu - (p.vol ?? 0) > Math.max(4 * DAG, 3 * elke)) p.punten.push("oud"); }

    // Wat er overheen ging eerst: het nieuwste, en nog een paar. Daarna gewone, want niet elke opslag laat zien dat er iets overheen ging.
    const over = opTijd(er.filter((o) => o.eerder)), klein = (l: Staat[]) => { const k = l.filter((o) => o.size <= KLEIN); return k.length ? k : l; }, pas = klein(over.length ? over : opTijd(er)).slice(-4);
    const kies = new Set([...(laatst ? [laatst] : []), ...wijzigingen.slice(-1), ...willekeurig(vol.filter((o) => o.eerder && o !== laatst), 2), ...pas, ...willekeurig(klein(over).filter((o) => !pas.includes(o)), 8), ...willekeurig(klein(er.filter((o) => !o.eerder)), over.length ? 4 : 8)]);
    const gezien = new Map<string, boolean | null>(), goed = async (o: Staat) => { if (!gezien.has(o.key)) gezien.set(o.key, await klopt(s, keys, o)); return gezien.get(o.key)!; };
    for (const o of kies) await goed(o);
    const stuk = opTijd([...kies].filter((o) => gezien.get(o.key) === false));
    if (stuk.length) {
      p.punten.push("kapot"); eerder(stuk[0].at);
      const eerste = stuk.find((o) => o.key.startsWith("blobs/")), rij = eerste ? (eerste.eerder ? over : opTijd(er)) : [], t = eerste ? rij.indexOf(eerste) : -1;
      if (t > 0) eerder(await omslag(rij.slice(0, t + 1), goed));
    } else if (kies.size && ![...gezien.values()].some((v) => v !== null)) throw new Error("Er is wel een lijst, maar geen bestand te lezen.");
    for (const v of gezien.values()) if (v !== null) { p.geopend++; if (!v) p.kapot++; }

    for (const o of opTijd((await s.list("db/los/")).map((x) => ({ ...x, eerder: 0 }))).reverse().slice(0, 5)) { const tot = await s.vastTot(o.key); if (tot && tot > x.nu) { p.slot = tot; break; } }
    if (vast && weg.length) { p.punten.push("gewist"); p.gewist = weg.length; eerder(weg[0].at); }
    // Een back-up waar je cloud nog bij kan om te wissen. Staat alles er een tijd op slot, dan is het ook goed.
    if (p.back && !vast && !(await s.slotDagen().catch(() => 0))) p.punten.push("los");
  } catch (e) { console.warn(`nakijken, ${st.name}:`, (e as Error).message); p.punten = ["stil"]; }
  p.mis = p.punten.some((x) => ERNSTIG.includes(x));
  return p;
}

let bezig: { sinds: number; fout?: string } | null = null;
export const stand = () => bezig;
const plekken = (c: AdminConfig) => c.stores.filter((s) => s.type === "s3" && s.endpoint);
/** Voor de schermen: wat er de laatste keer uitkwam, en of Beheer nu vanzelf weer mag kijken. */
export function kort(c: AdminConfig) {
  const u = c.console.nagekeken;
  // Huur je je cloud, dan is de opslag van je aanbieder.
  if (!c.console.done || c.console.alleenDienst || (c.console.dienst?.orderId && !heeftHulp(c)) || !plekken(c).length) return null;
  return { at: u?.at ?? null, mis: !!u?.mis, tijd: (!bezig || !!bezig.fout) && Date.now() - (u?.at ?? 0) > (u?.mis ? DAG : WEEK) };
}

/** Kijkt, en bewaart wat eruit kwam. `bewaar` krijgt de kluis zoals hij dan is. */
export function begin(c: AdminConfig, bewaar: (zet: (d: AdminConfig) => void) => void): Promise<void> {
  if (bezig && !bezig.fout) return Promise.resolve();
  const l = plekken(c); if (!l.length) throw new Error("Er is nog geen opslag om na te kijken.");
  const b: NonNullable<typeof bezig> = bezig = { sinds: Date.now() }, nu = b.sinds;
  return doorgaan(async () => {
    const m = await readManifest(c), alle = await Promise.all(l.map((s) => kijkBij(c, s, { slaapt: m?.state === "asleep", nu, bekend: c.console.gewistBekend })));
    // Geen enkele opslag: dan ligt het aan de verbinding van dit toestel, en zegt het niets over je back-ups.
    if (alle.every((p) => p.punten.includes("stil"))) throw new Error("Geen enkele opslag geeft nu antwoord. Kijk of dit toestel verbinding heeft.");
    const sinds = alle.flatMap((p) => p.sinds ?? []);
    bewaar((d) => { d.console.nagekeken = { at: nu, plekken: alle, mis: alle.some((p) => p.mis), sinds: sinds.length ? Math.min(...sinds) : null }; });
    bezig = null;
  }).catch((e: Error) => { b.fout = e.message; });
}
/** De eigenaar haalde zelf iets weg: wat tot nu toe gewist is, telt niet meer mee. */
export function bekend(c: AdminConfig, nu = Date.now()) {
  const u = c.console.nagekeken; c.console.gewistBekend = u?.at ?? nu; if (!u) return;
  for (const p of u.plekken) { p.punten = p.punten.filter((x) => x !== "gewist"); p.gewist = 0; p.mis = p.punten.some((x) => ERNSTIG.includes(x)); if (!p.punten.includes("kapot")) p.sinds = null; }
  const s = u.plekken.flatMap((p) => p.sinds ?? []); u.mis = u.plekken.some((p) => p.mis); u.sinds = s.length ? Math.min(...s) : null;
}
