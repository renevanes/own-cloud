/**
 * Een handtekening vastleggen, en de pdf maken zodra iedereen tekende.
 *
 * Eerst staat alles in de database (en in een cloud met meer servers ook op een tweede), pas dan krijgt iemand te horen dat het gelukt is. De pdf komt
 * daarna: lukt dat nu niet, dan probeert de ronde het opnieuw, en gaat er geen handtekening verloren.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { fail } from "../bestanden/basis.js";
import { bewaar } from "../bestanden/bewaard.js";
import { linkHooguit } from "../bestanden/linkslot.js";
import { liveFolder } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { noteer } from "../centraallog/vang.js";
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { bedrijfVan, makerBij } from "../facturen/index.js";
import { bestandsnaam, legNeer } from "../inkoop/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { zetBekend } from "../papieren/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { boundedWork, storageFull } from "../work.js";
import { maakBewijs } from "./bewijs.js";
import type { Contract } from "./contract.js";
import type { Tekening } from "./lijnen.js";
import { bestandVan, DEEL, dicht, haal, log, logVan, maakLos, mensenVan, veldVan, verleng, type Mens, type Regel, type Stuk } from "./opslag.js";
import { zetErin } from "./pdfdraad.js";

// Rene wil voorlopig geen meldingen op de telefoon (27-12-2026): deze staan alleen in de lijst, tot je ze zelf aanzet.
registreerSoort({ id: "delen.ondertekend", onderdeel: "delen", deel: DEEL, naam: "Iemand ondertekende", uitleg: "Als iemand een stuk ondertekent dat jij klaarzette, of zegt dat het niet doorgaat.", standaard: { telefoon: false, computer: false }, direct: true });

/** Zo lang kan iemand het getekende stuk daarna nog ophalen. */
const NA_AFLOOP = 30;

/** Van wie het stuk komt: het bedrijf waar de klant bij hoort, of anders de eigen naam. */
export function afzenderVan(s: Pick<Stuk, "user_id" | "klant_id" | "contract">): string {
  if (s.contract) { const { naam } = (JSON.parse(s.contract) as Contract).ik; if (naam) return naam; }
  return (s.klant_id && bedrijfVan(s.user_id, makerBij(s.user_id, s.klant_id)).naam) || getUser(s.user_id)?.name || "";
}
const bericht = (s: Stuk, titel: string, tekst: string, sleutel: string) => {
  const taal = taalVoor(s.user_id); meld(s.user_id, "delen.ondertekend", { vertaald: true, titel: vertaalBericht(taal, titel, { los: true }), tekst, link: `deel/${DEEL}/${s.id}`, sleutel: `teken:${s.id}:${sleutel}` });
};
/** In het dossier van de klant komt er een regel bij, zoals bij een vraag op de klantpagina. */
function bijKlant(s: Stuk, tekst: string) {
  if (!s.klant_id || !db.prepare("SELECT 1 FROM klanten WHERE id = ? AND user_id = ?").get(s.klant_id, s.user_id)) return;
  const nu = Date.now(); db.prepare("INSERT INTO klant_contact (id,user_id,klant_id,moment,soort,tekst,gemaakt) VALUES (?,?,?,?,'bericht',?,?)").run(crypto.randomUUID(), s.user_id, s.klant_id, nu, vertaalBericht(taalVoor(s.user_id), tekst, { los: true }), nu);
}
const zeker = async () => { if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens."); };
/** De laatste stand, en alleen als er nog getekend kan worden: twee keer tikken of net ingetrokken geeft nooit een tweede handtekening. */
function nog(m: Mens): { s: Stuk; m: Mens } {
  const s = haal(m.stuk_id), nu = mensenVan(m.stuk_id).find((x) => x.id === m.id);
  if (!s || !nu || s.status !== "open" || nu.status !== "wacht") throw fail(409, "Dit is al afgehandeld. Open de pagina opnieuw.");
  return { s, m: nu };
}

export interface Zet { naam: string; tekening: Tekening | null; ip: string; toestel: string; code: boolean }
/** Vraag van tevoren of het nog over hetzelfde bestand gaat; hier staat alleen wie, wanneer en hoe. */
export async function onderteken(wie: Mens, z: Zet): Promise<void> {
  const { s, laatste } = db.transaction(() => {
    const { s, m } = nog(wie), nu = Date.now();
    db.prepare("UPDATE teken_mensen SET status='getekend', op=?, tekende=?, lijnen=?, ip=?, toestel=?, code=? WHERE id=?").run(nu, z.naam, z.tekening ? JSON.stringify(z.tekening) : null, z.ip, z.toestel, Number(z.code), m.id);
    log(s, "getekend", z.naam, nu); const laatste = mensenVan(s.id).every((x) => x.status === "getekend");
    db.prepare("UPDATE teken_stukken SET status=?, gewijzigd=? WHERE id=?").run(laatste ? "maken" : "open", nu, s.id);
    if (!m.ik) bijKlant(s, `${z.naam} heeft "${s.titel}" ondertekend.`);
    return { s, laatste };
  })();
  await zeker();
  if (!wie.ik) bericht(s, laatste ? "Iedereen heeft ondertekend" : `${z.naam} heeft ondertekend`, s.titel, wie.id);
  // Meestal is de pdf er binnen een seconde. Duurt het langer, dan gaat dat achter de schermen verder.
  if (laatste) await Promise.race([maakAf(s.id).catch(() => {}), new Promise((ok) => { setTimeout(ok, 8000).unref(); })]);
}
export async function weiger(wie: Mens, reden: string, ip: string, toestel: string): Promise<void> {
  const s = db.transaction(() => {
    const { s, m } = nog(wie), nu = Date.now();
    db.prepare("UPDATE teken_mensen SET status='nee', op=?, reden=?, ip=?, toestel=? WHERE id=?").run(nu, reden, ip, toestel, m.id);
    log(s, "nee", m.naam, nu); db.prepare("UPDATE teken_stukken SET status='nee', gewijzigd=? WHERE id=?").run(nu, s.id); maakLos(s);
    bijKlant(s, `${m.naam} wilde "${s.titel}" niet ondertekenen.`); return s;
  })();
  await zeker(); bericht(s, `${wie.naam} ondertekent niet`, reden ? `${s.titel}: ${reden}` : s.titel, wie.id);
}

// ───────── De getekende pdf ─────────

const bezig = new Set<string>();
const naamKlaar = (naam: string, taal: string) => bestandsnaam([naam.replace(/\.pdf$/i, ""), taal === "en" ? "(signed)" : "(ondertekend)"], ".pdf");
/** Maakt de pdf met de handtekeningen en het bewijs, legt hem naast het origineel en zet hem vast. */
export async function maakAf(id: string): Promise<void> {
  if (bezig.has(id) || !runtime.isLeader() || dicht()) return; bezig.add(id);
  try {
    const s = haal(id); if (s?.status !== "maken") return;
    await boundedWork("tekenen", 1, async () => {
      const f = bestandVan(s), local = await ensureLocal(f.path!, { stil: true }); if (!local) throw fail(503, "De pdf is nu niet op te halen uit je opslag.");
      const bytes = fs.readFileSync(local); if (crypto.createHash("sha256").update(bytes).digest("hex") !== s.sha256) throw fail(409, "De pdf is niet meer dezelfde als toen er getekend werd.");
      const nu = Date.now(), mensen = mensenVan(id), regels: Regel[] = [...logVan(id), { id: "", op: nu, wat: "klaar", wie: "" }], bladen = JSON.parse(s.bladen) as unknown[];
      const { pdf: stempels, bewijs } = maakBewijs({ stuk: s, bestand: f.name, aantal: bladen.length, mensen, log: regels, afzender: afzenderVan(s) });
      const uit = Buffer.from(await zetErin({ bytes, stempels, bewijs, op: mensen.flatMap((m, i) => { const veld = veldVan(m); return veld ? [{ stempel: i, veld }] : []; }) }));
      let map = f.parent_id; try { liveFolder(s.user_id, map); } catch { map = null; }
      const klaar = await legNeer(s.user_id, uit, map as number, naamKlaar(f.name, s.taal));
      if (haal(id)?.status !== "maken") return;
      db.transaction(() => {
        bewaar(klaar.id, s.user_id, `teken:${id}`, "9999-12-31"); log(s, "klaar", "", nu); verleng(s, Math.min(NA_AFLOOP, linkHooguit(s.user_id)), nu);
        db.prepare("UPDATE teken_stukken SET status='klaar', klaar_id=?, klaar_sha=?, klaar_op=?, fout='', gewijzigd=? WHERE id=?").run(klaar.id, klaar.sha256, nu, nu, id);
      })();
      naarPapieren(s, klaar.id);
    });
  } catch (e) {
    const code = (e as { statusCode?: number }).statusCode, zin = storageFull(e) ? "Je opslag is vol. Maak ruimte, dan gaat het vanzelf verder." : code && code < 600 ? (e as Error).message : "De getekende pdf maken lukte nog niet. We proberen het vanzelf opnieuw.";
    db.prepare("UPDATE teken_stukken SET fout=?, gewijzigd=? WHERE id=? AND status='maken'").run(zin, Date.now(), id); noteer("error", "taak", `Ondertekenen: de pdf maken lukte niet (${(e as Error).message}).`); throw e;
  } finally { bezig.delete(id); }
}
/** Van een contract dat hier gemaakt is weten we alles al. In Papieren staat het dan klaar om na te kijken, met de einddatum en opzegtermijn. */
function naarPapieren(s: Stuk, file: number) {
  if (!s.contract) return; const { velden, klant } = JSON.parse(s.contract) as Contract;
  try { zetBekend(s.user_id, file, { afzender: klant.naam, titel: s.titel, soort: "contract", datum: dagHier(), begin: velden.begin, eind: velden.eind, opzeg: velden.opzeg }); } catch (e) { console.warn("contract naar Papieren:", (e as Error).message); }
}
const OPNIEUW = 10 * 60_000;
/** Elke minuut: een pdf die er nog niet is, bijvoorbeeld omdat de cloud net herstartte. Ging het mis, dan na tien minuten nog eens. */
export async function tekenRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht()) return;
  for (const id of db.prepare("SELECT id FROM teken_stukken WHERE status = 'maken' AND (fout = '' OR gewijzigd < ?) ORDER BY gewijzigd LIMIT 5").pluck().all(nu - OPNIEUW) as string[]) await maakAf(id).catch(() => {});
}
