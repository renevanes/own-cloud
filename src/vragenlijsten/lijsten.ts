/** Wat het scherm in de app (index.ts) en de pagina achter een link (paginas.ts) delen: de rijen, en een antwoord opslaan. */
import crypto from "node:crypto";
import { linksVan } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld } from "../meldingen/index.js";
import { getUser } from "../users.js";
import { ANONIEM_VANAF, leesAntwoorden, uitslag, type Antwoord, type Ingevuld, type Vraag } from "./vragen.js";

export const DEEL = "vragenlijsten", VRAGEN_FEATURE = "vragenlijsten-v1";
export const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(VRAGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
const MAX_ANTWOORDEN = 5000, UUR = 3600e3;

export interface Lijst {
  id: string; user_id: number; titel: string; uitleg: string; vragen: string; status: "concept" | "open" | "dicht"; tot: number | null;
  anoniem: number; samen: number; token: string | null; link_tot: number | null; herinnerd: number | null; gemaakt: number; gewijzigd: number;
}
export interface Rij { id: string; user_id: number | null; naam: string; antwoorden: string; gemaakt: number | null }

export const haal = (id: string) => db.prepare("SELECT * FROM vragenlijsten WHERE id = ?").get(id) as Lijst | undefined;
export const vragenVan = (l: Lijst) => JSON.parse(l.vragen) as Vraag[];
export const isOpen = (l: Lijst, nu = Date.now()) => l.status === "open" && (l.tot === null || l.tot > nu);
export const aantal = (l: Lijst) => db.prepare("SELECT COUNT(*) FROM vragenlijst_antwoorden WHERE lijst_id = ?").pluck().get(l.id) as number;
/** Verandert er iets aan de vragen of aan de anonimiteit terwijl iemand invult, dan moet diegene het opnieuw zien. */
export const versie = (l: Lijst) => crypto.createHash("sha256").update(`${l.anoniem}${l.vragen}`).digest("hex").slice(0, 12);
export const linkWerkt = (l: Lijst, nu = Date.now()) => !!l.token && (l.link_tot ?? 0) > nu && linksVan(l.user_id) && onderdeelAan(DEEL, l.user_id) && getUser(l.user_id)?.status === "active";

/** Bij een anonieme lijst op een willekeurige volgorde (het nummer is willekeurig). */
export const rijen = (l: Lijst) => db.prepare(`SELECT * FROM vragenlijst_antwoorden WHERE lijst_id = ? ORDER BY ${l.anoniem ? "id" : "gemaakt DESC, id"}`).all(l.id) as Rij[];
export const ingevuld = (r: Rij): Ingevuld => ({ naam: r.naam, antwoorden: JSON.parse(r.antwoorden) as Antwoord[] });
export const teWeinig = (l: Lijst, n = aantal(l)) => !!l.anoniem && n < ANONIEM_VANAF;
/** null = er is (nog) niets te laten zien. */
export const uitslagVan = (l: Lijst, open: boolean) => (teWeinig(l) ? null : uitslag(vragenVan(l), rijen(l).map(ingevuld), open));

/** Slaat een antwoord op. `wie` = iemand uit de cloud, anders de naam die een bezoeker opgaf. Geeft het nummer van het antwoord. */
export function antwoord(l: Lijst, wie: number | string, ruw: unknown[], versieGezien: string, nu = Date.now()) {
  db.transaction(() => {
    const vers = haal(l.id);
    if (!vers || !isOpen(vers, nu)) throw fout(409, "Deze vragenlijst is gesloten");
    if (versie(vers) !== versieGezien) throw fout(409, "De vragen zijn net gewijzigd. Open de vragenlijst opnieuw.");
    const goed = JSON.stringify(leesAntwoorden(vragenVan(vers), ruw)), ik = typeof wie === "number" ? wie : null, naam = ik === null ? String(wie) : getUser(ik)?.name ?? "";
    const plek = ik === null ? undefined : db.prepare("SELECT klaar FROM vragenlijst_wie WHERE lijst_id = ? AND user_id = ?").get(l.id, ik) as { klaar: number } | undefined;
    if (plek?.klaar && vers.anoniem) throw fout(409, "Je hebt al geantwoord. Omdat het anoniem is, kun je dat niet meer wijzigen.");
    if (plek?.klaar && db.prepare("UPDATE vragenlijst_antwoorden SET antwoorden = ?, gemaakt = ? WHERE lijst_id = ? AND user_id = ?").run(goed, nu, l.id, ik).changes) return;
    if (aantal(vers) >= MAX_ANTWOORDEN) throw fout(409, "Er zijn al te veel antwoorden op deze vragenlijst");
    db.prepare("INSERT INTO vragenlijst_antwoorden (id, lijst_id, user_id, naam, antwoorden, gemaakt) VALUES (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), l.id, vers.anoniem ? null : ik, vers.anoniem ? "" : naam, goed, vers.anoniem ? null : nu);
    if (ik !== null) db.prepare("UPDATE vragenlijst_wie SET klaar = 1 WHERE lijst_id = ? AND user_id = ?").run(l.id, ik);
  })();
  // Zonder te zeggen wie: dat staat op het scherm. Bij een anonieme lijst pas als er een uitslag is, want ook het tijdstip kan iemand verraden.
  if (l.user_id === wie || (l.anoniem && aantal(l) !== ANONIEM_VANAF)) return;
  meld(l.user_id, "delen.vragenantwoord", { titel: l.anoniem ? "De uitslag van je vragenlijst is er" : "Er is een antwoord op je vragenlijst", tekst: l.titel, link: `deel/${DEEL}/${l.id}`, sleutel: `vragenantwoord:${l.id}:${l.anoniem ? "uitslag" : Math.floor(nu / UUR)}` });
}
