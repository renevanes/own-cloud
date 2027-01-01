/**
 * Onderhoud met het tijdelijke pasje van GitHub (src/onderhoud/githubpas.ts): zonder wachtwoord en zonder sleutels van aanbieders.
 * Kan het zo niet, dan geeft dit null en gaat "Mijn cloud" verder zoals het altijd deed.
 */
import { resolve4 } from "node:dns/promises";
import { sleep } from "../cluster/adapters/http.js";
import type { Buitenuitslag } from "../cluster/buitentest.js";
import { publiek } from "../onderhoud/githubpas.js";
import { regelsVanStand } from "./standeigenaar.js";
import { vraagServer, type Antwoord } from "./mijncloud-basis.js";

export interface PasOpties {
  domein: string; pasje(publiek: string): Promise<string | null>; log(s: string): void; lees?: boolean; wachtMs?: number; maxWachtMs?: number;
  zoekAdres?: (host: string) => Promise<string[]>; vraag?: (ip: string, host: string, pad: string, body?: unknown, pas?: string) => Promise<Antwoord>;
}
/** Dit doet je cloud zelf; hier vragen we het alleen. */
const INGREEP = ["reserve-herstarten", "reserve-vervangen", "reserve-schone-schijf", "hoofd-schone-schijf"];
/** Al het andere heeft de sleutels nodig, en die geeft GitHub pas na goedkeuring (mijn-cloud.yml). */
export const MET_PASJE = ["status", "bijwerken", ...INGREEP];
/** En dit doet scripts/mijn-cloud.ts met `meldUitslag`. */
export const ZONDER_SLEUTELS = [...MET_PASJE, "uitslag-melden"];
const PAD = "/api/onderhoud/github";

/** Of een server een echte versie draait (cluster/uitgave.ts). Een oudere versie van je cloud zegt daar niets over. */
const echtZin = (e: { door: string; zelf: boolean } | null | undefined) => e === undefined ? "" : !e ? ", echtheid nog niet nagekeken" : e.door === "toch" ? ", toegelaten zonder echtheidskenmerk" : `, echt (${e.door === "sleutel" ? "onze sleutel" : "verklaring van GitHub"}${e.zelf ? ", zelf nagekeken" : ""})`;

/** Vraagt GitHub om een pasje; alleen in een taak met `id-token: write`. */
export async function haalPasje(aud: string, env = process.env): Promise<string | null> {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL, sleutel = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !sleutel) return null;
  const r = await fetch(`${url}&audience=${encodeURIComponent(aud)}`, { headers: { authorization: `Bearer ${sleutel}` }, signal: AbortSignal.timeout(30_000) });
  return r.ok ? ((await r.json()) as { value?: string }).value ?? null : null;
}

/** Er kunnen adressen in de DNS staan waar je cloud niet meer draait: daar klopt het certificaat niet, dus het volgende. Elke vraag krijgt een nieuw pasje. */
async function stuurMetPas(o: PasOpties, body: unknown): Promise<Antwoord | null> {
  const host = `cloud.${o.domein}`, vraag = o.vraag ?? ((ip, h, pad, b, pas) => vraagServer(ip, h, pad, b, undefined, undefined, pas));
  for (const ip of await (o.zoekAdres ?? resolve4)(host).catch(() => [] as string[])) {
    const pas = await o.pasje(publiek(o.domein)).catch(() => null);
    if (!pas) return null;
    const a = await vraag(ip, host, PAD, body, pas).catch(() => null);
    if (a && a.status < 500 && a.status !== 404) return a;
  }
  return null;
}

/** Zet de uitslag van een back-uptest op een tijdelijke server ook in je app. Lukt dat niet, dan verandert dat niets aan de test zelf. */
export async function meldUitslag(o: PasOpties, uitslag: Buitenuitslag): Promise<boolean> {
  const a = o.domein ? await stuurMetPas(o, { actie: "uitslag", uitslag }) : null, goed = a?.status === 200;
  o.log(goed ? "✓ De uitslag staat nu ook in je app, bij Back-uptests"
    : `○ De uitslag kon niet in je app worden gezet. ${a?.status === 400 && /^Deze uitslag/.test(a.json?.error ?? "") ? a.json.error : "Je cloud antwoordt niet, of kent dit nog niet."} Aan de test zelf verandert dat niets`);
  return goed;
}

export async function metPasje(actie: string, o: PasOpties): Promise<{ draait: boolean; gezondheid?: string[] } | null> {
  if (!MET_PASJE.includes(actie) || !o.domein) return null;
  const wacht = o.wachtMs ?? 10_000, stuur = (wat: string) => stuurMetPas(o, { actie: wat });
  const stand = async () => { const a = await stuur("status"); return a?.status === 200 && a.json?.cluster ? a.json : null; };

  const begin = await stand();
  if (!begin) return null;
  o.log("✓ Je cloud herkent het pasje van GitHub; er is geen wachtwoord gebruikt");
  const u = begin.cluster.update;
  if (actie === "status") {
    for (const n of begin.cluster.nodes.filter((x: { status: string }) => x.status !== "removed"))
      o.log(`  ${n.isLeader ? "Hoofdcloud" : n.kind === "witness" ? "Getuige" : "Reserve"} in ${n.place}: ${n.status !== "ready" ? "wordt aangesloten" : n.isLeader || Date.now() - (n.lastContact ?? 0) < 60_000 ? "doet mee" : "antwoordt niet"}, versie ${u?.nodes?.[n.id]?.version ?? "onbekend"}${echtZin(u?.nodes?.[n.id]?.echt)}`);
    if (u?.echt?.onecht) o.log(`○ Versie ${u.echt.onecht.version} is tegengehouden: ${u.echt.onecht.waarom}`);
    const mis = (begin.gezondheid?.checks ?? []).filter((c: { status: string }) => c.status === "fail" || c.status === "warn").length;
    o.log(mis ? `○ ${mis} ${mis === 1 ? "punt vraagt" : "punten vragen"} aandacht bij Gezondheid` : "✓ Bij Gezondheid is alles in orde");
    return { draait: true, ...(o.lees ? { gezondheid: [
      ...begin.cluster.nodes.filter((n: any) => n.status !== "removed").map((n: any) => `NODE ${JSON.stringify({ ...n, ip: undefined, ipv4: undefined, ipv6: undefined, cluster_url: undefined, url: undefined, provider_ref: undefined })}`),
      ...(begin.gezondheid?.checks ?? []).map((c: any) => `CHECK ${c.status} ${c.id}: ${c.title}. ${c.detail}`.slice(0, 300)),
      `BEWAKING ${JSON.stringify({ ...begin.bewaking, punten: undefined }).slice(0, 9000)}`,
      `RUIMTE ${JSON.stringify(begin.opslag?.schijf?.delen ?? null)}`,
      ...(begin.logboek?.regels ?? []).filter((r: any) => /schijf|ruimte|vrij|traag|stil/i.test(r.tekst)).slice(0, 40).map((r: any) => `LOG ${new Date(r.at).toISOString().slice(5, 19)} ${r.waar} ${r.tekst} | ${(r.detail ?? "").slice(0, 900)}`),
    ] } : {}) };
  }
  if (INGREEP.includes(actie)) {
    const r = await stuur(actie);
    if (r?.status !== 200) return null; // een oudere versie van je cloud kent dit nog niet
    o.log(r.json.begonnen ? "✓ Je cloud is begonnen en doet de rest zelf. Kies later 'status'" : r.json.vraag ? "○ Je cloud vraagt het eerst: zeg ja in de app bij Bewaking en onderhoud" : `○ Er is niets veranderd: ${r.json.niet}`);
    return { draait: true };
  }
  o.log(`  Je cloud draait versie ${u.current}`);
  const r = await stuur("bijwerken");
  if (r?.status === 400 && /al de nieuwste/.test(r.json?.error ?? "")) { o.log("✓ Dat is de nieuwste versie"); return { draait: true }; }
  if (r?.status === 200 && r.json?.vraag) { o.log(`○ Versie ${r.json.versie} staat klaar. Je cloud vraagt het eerst: zeg ja in de app bij Bewaking en onderhoud`); return { draait: true }; }
  if (r?.status !== 200 && r?.status !== 409) throw new Error(`Bijwerken lukte niet: ${r?.json?.error ?? r?.status ?? "geen antwoord"}`);
  o.log("  Bijwerken gestart; je cloud is zo even weg");
  for (const eind = Date.now() + (o.maxWachtMs ?? 30 * 60_000); Date.now() < eind;) {
    await sleep(wacht);
    const nu = (await stand())?.cluster.update;
    if (nu?.failed?.version && nu.failed.at !== u.failed?.at) throw new Error(`Versie ${nu.failed.version} startte niet goed; je cloud draait versie ${nu.current}`);
    if (nu && (!nu.running || nu.proef) && nu.current !== u.current) { o.log(`✓ Je cloud draait nu versie ${nu.current}`); return { draait: true }; }
    if (nu && !nu.running && !nu.available) { o.log("✓ Alle servers draaien de nieuwste versie"); return { draait: true }; }
  }
  throw new Error("Het bijwerken duurt te lang. Kies over een kwartier 'status'.");
}
