/**
 * 'kopie-upcloud': een kopie van alles bij UpCloud, naast de twee opslagplaatsen bij Scaleway. Zo blijft je cloud bestaan als er
 * bij Scaleway niets meer is, en heeft een reserve bij UpCloud zijn gegevens dichtbij. Een eigen bucket: wat er nog stond van de
 * tijd dat je cloud bij UpCloud draaide, blijft zoals het is. Elke stap kan opnieuw.
 */
import { sleep } from "../cluster/adapters/http.js";
import { UpCloudOpslag } from "../cluster/adapters/upcloud-opslag.js";
import { adminProof, prepareStore, saveAdminCopy } from "../cluster/admin.js";
import { makeStore, type StoreConfig } from "../cluster/stores.js";
import { sleutelWerkt } from "./extraopslag.js";
import type { AdminConfig } from "./vault.js";
import { SLEUTEL, verpakSleutel, type Antwoord } from "./mijncloud-basis.js";

/** Begint met de aanbieder, voor de kosten in de app; 'tweede-opslag' laat deze staan. */
export const KOPIE = "upcloud-kopie";
export const KOPIE_BUCKET = "mijn-cloud-kopie";
const GEBRUIKER = "kopie";

export async function koppelKopie(x: {
  c: AdminConfig; masterKey: string; wachtwoord: string; velden: Record<string, string>; naam: string; url?: (adres: string) => string;
  vraag: (body: unknown) => Promise<Antwoord>; log: (s: string) => void; wachtMs: number; maxWachtMs: number;
}) {
  const { c, log } = x, stap = (s: string) => log(`✓ ${s}`);
  const huidig = c.stores.find((s) => s.name === KOPIE);
  let kopie = huidig && await sleutelWerkt(huidig) ? huidig : null;
  if (!kopie) {
    const opslag = new UpCloudOpslag(x.velden, x.wachtMs);
    log("  Opslag klaarzetten bij UpCloud (nieuwe opslag kan een halfuur duren)");
    const p = await opslag.zorgVoor(x.naam);
    const nieuw: StoreConfig = { name: KOPIE, type: "s3", purpose: "backup", country: p.land, endpoint: (x.url ?? ((a) => `https://${a}`))(p.adres), region: p.regio, bucket: KOPIE_BUCKET, ...(await opslag.nieuweSleutel(p.uuid, GEBRUIKER)) };
    await opslag.zorgVoorBucket(p.uuid, KOPIE_BUCKET);
    if (!(await sleutelWerkt(nieuw, x.wachtMs, 24))) throw new Error("De opslag bij UpCloud werkt nog niet; er is niets veranderd. Probeer het over een paar minuten opnieuw.");
    for (const s of await prepareStore(nieuw)) if (!s.ok) log(`! ${s.label}: niet gelukt; de opslag werkt wel`);
    kopie = nieuw;
  }
  await makeStore(kopie).put(SLEUTEL, verpakSleutel(x.masterKey, x.wachtwoord));
  const store = kopie, koppel = () => x.vraag({ store, proof: adminProof(x.masterKey, store) });
  let a: Antwoord | null = await koppel();
  if (a.status !== 200) throw new Error(`Koppelen lukte niet (${a.status}). Probeer het over een paar minuten opnieuw.`);
  c.stores = [...c.stores.filter((s) => s.name !== KOPIE), store];
  if ((await saveAdminCopy(c)) < c.stores.length) throw new Error("De gegevens van je cloud konden niet in alle opslagplaatsen worden bewaard. Kies opnieuw 'kopie-upcloud'.");
  stap("Je cloud gebruikt nu ook de opslag bij UpCloud");
  const eind = Date.now() + x.maxWachtMs;
  for (; !(a?.status === 200 && a.json?.complete); a = await koppel().catch(() => null)) {
    if (Date.now() > eind) throw new Error("Het kopiëren loopt nog; je cloud gaat vanzelf door. Kies later opnieuw 'kopie-upcloud'.");
    await sleep(x.wachtMs);
  }
  stap("Alles staat nu ook bij UpCloud");
}
