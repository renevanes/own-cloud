// taal: niet vertalen (meldingen voor in het logboek)
/**
 * De winkel met stijlen: elke stijl wordt los uitgegeven, met een eigen versie (scripts/stijlen-uitgeven.sh zet ze bij de uitgave "stijlen" van deze
 * repository). Hier haalt de cloud de lijst en een pakket op. De lijst is ondertekend met de sleutel van Eigen Cloud, dezelfde als van de app en de
 * servers, en daarin staat de vingerafdruk van elk pakket. Alleen de cloud praat met de winkel; een toestel krijgt alles van je cloud.
 */
import crypto from "node:crypto";
import { ondertekendMet, SLEUTELS } from "../cluster/uitgave.js";
import { haalOp } from "../veiligophalen.js";
import { beschrijvingFout, BOUWSTENEN, KOP, uitpakken, type Pakket, type Uitgegeven } from "./pakket.js";

/** Aan te passen door tests. "uit": er is geen winkel, alleen de stijlen die bij de cloud zitten. */
export const bron = { adres: process.env.EIGEN_STIJLEN || "https://github.com/renevanes/own-cloud/releases/download/stijlen", sleutels: SLEUTELS };
const MIN = 60_000, VERS = 10 * MIN, HOOGUIT = 12;
let nu: { op: number; lijst: Map<string, Uitgegeven> } | null = null, bezig: Promise<void> | null = null, mislukt = 0;
const pakketten = new Map<string, Promise<Pakket>>();
export const vergeet = () => { nu = null; mislukt = 0; pakketten.clear(); };

const haal = async (naam: string, max: number) => {
  const r = await haalOp([bron.adres, naam].join("/"), { max, tijd: 15_000 });
  if (r.status !== 200) throw Object.assign(new Error(`de winkel met stijlen antwoordt ${r.status} voor ${naam}`), { weg: r.status === 404 });
  return r.data;
};
async function haalLijst() {
  const { lijst, handtekening } = JSON.parse((await haal("stijlen.json", 2 * 1024 ** 2)).toString()) as { lijst: string; handtekening: string };
  if (typeof lijst !== "string" || !lijst.startsWith(KOP) || !ondertekendMet(lijst, String(handtekening), bron.sleutels)) throw new Error("de lijst met stijlen is niet van ons");
  const goed = (JSON.parse(lijst.slice(KOP.length)) as Uitgegeven[]).filter((u) => u.stijl.bouwstenen <= BOUWSTENEN && !beschrijvingFout(u.stijl.id, u.stijl));
  nu = { op: Date.now(), lijst: new Map(goed.map((u) => [u.stijl.id, u])) };
}
/** Kijkt in de winkel als dat langer dan `ouder` geleden is. Lukt het niet, dan blijft gelden wat er het laatst stond. */
export async function kijk(ouder = VERS): Promise<void> {
  if (bron.adres === "uit" || Date.now() - (nu?.op ?? 0) < ouder || Date.now() - mislukt < MIN / 2) return;
  await (bezig ??= haalLijst().then(() => { mislukt = 0; }, (e) => { mislukt = Date.now(); console.error("stijlen:", (e as Error).message); }).finally(() => { bezig = null; }));
}
export const inWinkel = (id: string) => nu?.lijst.get(id);
export const winkel = () => [...(nu?.lijst.values() ?? [])];
/** Is de winkel nu niet te bereiken? */
export const dicht = () => bron.adres !== "uit" && mislukt > 0;

async function haalPakket(u: Uitgegeven): Promise<Pakket> {
  const data = await haal(u.bestand, 1024 ** 2);
  if (crypto.createHash("sha256").update(data).digest("hex") !== u.som) throw new Error(`stijl ${u.stijl.id}: de inhoud is niet wat wij uitgaven`);
  return uitpakken(u.stijl.id, data);
}
/** Een pakket uit de winkel. Even bewaard, want wie de plank bekijkt vraagt om een paar plaatjes en kiest er dan een. */
export async function pakketUit(id: string): Promise<Pakket | undefined> {
  const u = inWinkel(id); if (!u) return undefined;
  let p = pakketten.get(u.pad);
  if (!p) {
    pakketten.set(u.pad, (p = haalPakket(u))); if (pakketten.size > HOOGUIT) pakketten.delete(pakketten.keys().next().value!);
    p.catch(() => pakketten.delete(u.pad));
  }
  // Net een nieuwe versie uit? Dan kan de vorige al weg zijn: kijk opnieuw in de lijst.
  return p.catch(async (e) => { if (!(e as { weg?: boolean }).weg) throw e; await kijk(0); const nieuw = inWinkel(id); if (!nieuw || nieuw.pad === u.pad) throw e; return haalPakket(nieuw); });
}
