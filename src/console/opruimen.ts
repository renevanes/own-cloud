/**
 * Oude back-ups opruimen vanuit Beheer, waar de sleutel van je cloud niets mag wissen. Dat is met opzet: wie in je cloud inbreekt, kan je back-ups dan niet weggooien.
 * De eigenaar kan het wel, met zijn sterke sleutel, en die gaat hier niet langs een server. Het gaat in twee stappen. Eerst laat Beheer zien wat er weg mag en wat er
 * blijft, met alleen de gewone sleutel. Pas na een ja gaat precies dat weg.
 *
 * Wat weg mag kiest de eigenaar in zijn cloud, bij Back-ups en bij Regels. Een inbreker kan die keuze veranderen. Daarom staat er voor elke opslagplaats hoeveel
 * back-ups er blijven en van wanneer de oudste is, en gaat er niets weg zolang je cloud geen antwoord geeft: dan heb je ze misschien juist nodig.
 */
import { getAdapter } from "../cluster/adapters.js";
import type { ProviderAdapter } from "../cluster/adapters/types.js";
import { readManifest } from "../cluster/admin.js";
import { bereik } from "../cluster/bereik.js";
import { ALLES, kanRuilen } from "../cluster/bewaarschema.js";
import { keysFor } from "../cluster/config.js";
import { listChain } from "../cluster/keten.js";
import { S3Store, type StoreConfig } from "../cluster/stores.js";
import { haalWeg, inhoudVan, metSlot, som, uitdunplan } from "../cluster/uitdunnen.js";
import { alleenEigenaar, alsEigenaar, losHier, oefenresten, schemaNu, wisOefenresten } from "./backupsuitdunnen.js";
import { doorgaan } from "./bezig.js";
import { zonderSleutel } from "./sterk.js";
import { opslagBij } from "./opslagbij.js";
import type { AdminConfig } from "./vault.js";
import { watWeg, wegKeuze, wisBestanden } from "./weggegooidwissen.js";

interface Deel { aantal: number; bytes: number }
export interface Plek {
  naam: string; /** De aanbieder waar hij staat. */ bij: string; land: string | null; back: Deel; bestanden: Deel; /** Wat er van oefeningen met tijdelijke servers bleef staan. */ resten: Deel;
  /** Hoeveel volledige back-ups er daarna nog zijn, en van wanneer de oudste is. */
  blijft: number; oudste: number | null;
  stand: "kan" | "niets" | "weg" | "fout"; fout?: string;
}
export interface Stand {
  fase: "kijken" | "gekeken" | "wissen" | "klaar"; at: number; plekken: Plek[]; fout?: string;
  /** Wat de eigenaar koos: hoe lang back-ups blijven staat aan, gaat later in, of er blijft altijd alles. */
  schema: "aan" | "straks" | "uit"; dagen: number;
}
/** Zo lang geldt wat je zag. Daarna kijkt Beheer eerst opnieuw. */
const GELDIG = 3600e3;
let nu: Stand | null = null;
/** Precies wat de eigenaar zag, per opslagplaats: volledige back-ups, losse wijzigingen, weggegooide bestanden en resten van oefeningen. Alleen dat gaat weg, ook als de keuze intussen verandert. */
let lijst: { cloud: string; per: Map<string, { vol: string[]; wijzigingen: string[]; bestanden: string[]; oefeningen: string[] }> } | null = null;
export const stand = () => nu;
export const vergeet = () => { if (nu && !["kijken", "wissen"].includes(nu.fase)) { nu = null; lijst = null; } };

/** De aanbieders waar dit kan, elk met de opslagplaatsen waar het om gaat. */
export function plaatsen(c: AdminConfig): { a: ProviderAdapter; stores: StoreConfig[] }[] {
  const per = new Map<string, StoreConfig[]>();
  for (const s of alleenEigenaar(c.stores)) { const id = opslagBij(s) ?? ""; per.set(id, [...(per.get(id) ?? []), s]); }
  return [...per].flatMap(([id, stores]) => { const a = getAdapter(id); return a?.storage?.maken?.eigenaar ? [{ a, stores }] : []; });
}
/** De aanbieder waar we nu mee bezig zijn: waar iets weg kan, anders de eerste. Je hebt er per aanbieder een andere sleutel voor nodig, dus het gaat een voor een. */
export const waar = (c: AdminConfig) => { const l = plaatsen(c), id = nu?.plekken.find((p) => p.stand === "kan")?.bij; return l.find((x) => x.a.id === id) ?? l[0] ?? null; };
const bezet = () => { if (nu && ["kijken", "wissen"].includes(nu.fase)) throw new Error("Beheer is al bezig. Wacht tot dat klaar is."); };
const mis = (e: unknown) => (e as Error).message;

/** Wat er weg mag en wat er blijft. Verandert niets. */
export function kijk(c: AdminConfig): Promise<void> {
  bezet();
  const l = plaatsen(c); if (!l.length) throw new Error("Er is geen back-up waar je cloud zelf niets mag weghalen.");
  const s: Stand = nu = { fase: "kijken", at: Date.now(), plekken: [], schema: "uit", dagen: 0 };
  return doorgaan(async () => {
    const m = await readManifest(c);
    if (!m) throw new Error("Geen enkele opslag geeft nu antwoord. Er is niets veranderd.");
    if (m.state !== "asleep" && (await bereik(c, m, null)) !== "draait") throw new Error("Je cloud geeft nu geen antwoord. Ruim pas op als hij weer draait, want misschien heb je een oudere back-up nog nodig.");
    lijst = { cloud: c.cluster, per: new Map() };
    s.dagen = wegKeuze(m.weggegooid); s.schema = l.some(({ stores }) => stores.some((x) => schemaNu(m.opruimen, x.name, Infinity))) ? s.at < m.opruimen!.vanaf ? "straks" : "aan" : "uit";
    for (const [x, bij] of l.flatMap(({ a, stores }) => stores.map((x) => [x, a.id] as const))) {
      const p: Plek = { naam: x.name, bij, land: x.country ?? null, back: { aantal: 0, bytes: 0 }, bestanden: { aantal: 0, bytes: 0 }, resten: { aantal: 0, bytes: 0 }, blijft: 0, oudste: null, stand: "niets" };
      try {
        const store = new S3Store(x), keten = await listChain(store), schema = await metSlot(store, schemaNu(m.opruimen, x.name, s.at) ?? ALLES), plan = uitdunplan(keten, schema, { nu: s.at, ruil: kanRuilen(x, schema) });
        const los = await losHier(store, m.opruimen), oud = await watWeg(store, { sleutel: keysFor(c).manifest!, keuze: m.weggegooid, nu: s.at }), vol = [...plan.snapshots, ...los], weg = new Set(vol.map((v) => v.key));
        const rest = await oefenresten(store, s.at); p.resten = { aantal: rest.length, bytes: rest.reduce((n, r) => n + r.bytes, 0) };
        const over = inhoudVan(keten).stukken.filter((v) => !weg.has(v.key)).map((v) => v.ts);
        p.back = { aantal: vol.length, bytes: som(vol) + som(plan.segments) }; p.bestanden = { aantal: oud.length, bytes: som(oud) }; p.blijft = over.length; p.oudste = over.length ? Math.min(...over) : null;
        if (vol.length || plan.segments.length || oud.length || rest.length) { p.stand = "kan"; lijst.per.set(x.name, { vol: [...weg], wijzigingen: plan.segments.map((g) => g.key), bestanden: oud.map((o) => o.rel), oefeningen: rest.map((r) => r.id) }); }
      } catch (e) { p.stand = "fout"; p.fout = mis(e); }
      s.plekken.push(p);
    }
    s.fase = "gekeken";
  }).catch((e) => { s.fase = "klaar"; s.fout = mis(e); });
}

/** Weghalen wat `kijk` liet zien. `bewaar` krijgt een seintje als de sleutel het deed. */
export function ruim(c: AdminConfig, velden: Record<string, string>, bewaar: () => void): Promise<void> {
  bezet();
  const s = nu, l = lijst, w = waar(c);
  if (!s || !l || !w || s.fase !== "gekeken" || l.cloud !== c.cluster || Date.now() - s.at > GELDIG) throw new Error("Kijk eerst opnieuw wat er weg kan.");
  if (!s.plekken.some((p) => p.stand === "kan")) throw new Error("Er is nu niets om weg te halen.");
  s.fase = "wissen";
  return doorgaan(async () => {
    let goed = false;
    for (const p of s.plekken) {
      const x = w.stores.find((y) => y.name === p.naam), weg = l.per.get(p.naam); if (p.stand !== "kan" || !x || !weg) continue;
      try {
        // Eerst de volledige: aan de losse wijzigingen is te zien welke van een afgezette leider zijn (uitdunnen.ts).
        const ging = await alsEigenaar(x, await w.a.storage!.maken!.eigenaar!(velden, x.accessKey ?? "", x.endpoint), async (store) => (await haalWeg(store, weg.vol)) && (await haalWeg(store, weg.wijzigingen)) && (await wisBestanden(store, weg.bestanden)) && (await wisOefenresten(store, weg.oefeningen)));
        if (!ging) throw new Error("Dit mag nog niet weg. Het staat nog op slot, of deze sleutel mag hier niets wissen. Gebruik een sleutel van jezelf, niet van een toepassing.");
        p.stand = "weg"; goed = true;
      } catch (e) { p.stand = "fout"; p.fout = zonderSleutel(velden, mis(e)); }
    }
    if (goed) bewaar();
  }).catch((e) => { s.fout = zonderSleutel(velden, mis(e)); }).finally(() => { s.fase = "klaar"; });
}
