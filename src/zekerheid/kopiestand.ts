/**
 * Wat je cloud weet van de kopieën buiten de cloud: die op een telefoon (telefoonkopie.ts) en die thuis (thuiskopie.ts). Alleen lezen, los van hoe ze
 * worden opgehaald: zo kunnen ook de overzichten van je servers ze laten zien (apparaten.ts).
 */
import { db, getSetting } from "../db.js";
import { getUser, OWNER_ID } from "../users.js";

export const TELEFOON_STAND = "telefoonkopie", THUIS_STAND = "thuiskopie";
const DAG = 864e5;

// ───────── Op een telefoon ─────────

/** Zo oud mag de kopie op een telefoon worden voordat we waarschuwen: een telefoon ligt ook weleens een week niet aan de lader op wifi. */
export const VERS_TELEFOON_MS = 14 * DAG;

/** Wat iemand kan kiezen, in de volgorde waarin het voorgaat als niet alles past; bijlagen en bestanden gaan samen. De database zit er altijd bij. */
export const DELEN = ["bijlagen", "bestanden", "klein", "mail", "fotos"] as const;
export type Deel = (typeof DELEN)[number];
/** Bij welk deel een bestand hoort. `mail`: de mails zoals ze binnenkwamen; hun tekst staat al in de database. */
export const deelVan = (sleutel: string): Deel => (sleutel.startsWith("blobs/mail/attachments/") ? "bijlagen" : sleutel.startsWith("blobs/mail/") ? "mail" : sleutel.startsWith("blobs/photos/thumbs/") ? "klein" : sleutel.startsWith("blobs/photos/") ? "fotos" : "bestanden");
/** Uit "bijlagen,klein"; wat we niet kennen telt niet. Wie de grote foto's wil, krijgt ook de kleine: zonder die is een overzicht niet te laden. */
export const kiesDelen = (s: string): Deel[] => { const l = new Set(s.split(",")); if (l.has("fotos")) l.add("klein"); return DELEN.filter((d) => l.has(d)); };

export interface TelefoonKopie { id: string; naam: string; /** Het toestel in de lijst met toestellen (src/toestellen). */ toestel?: string; sinds: number; /** Wanneer de telefoon voor het laatst iets ophaalde. */ gezien?: number;
  /** Tijdstip van de nieuwste volledige back-up waarvan alles op de telefoon staat: zo oud is de kopie echt. */ heel?: number;
  bytes?: number; bestanden?: number; totaal?: number; delen?: Deel[]; /** Hoeveel bytes hij mag nemen; 0 = zoveel als er past. */ max?: number;
  /** Wat er niet bij paste: aantal bestanden en bytes. */ rest?: number; restBytes?: number; /** Waarom het niet verder gaat, bijvoorbeeld te weinig ruimte. */ reden?: string }
/** Zonder de telefoons die zijn afgesloten: die gooien hun kopie weg. */
export function telefoonKopieen(): TelefoonKopie[] {
  try { return (JSON.parse(getSetting(TELEFOON_STAND) || "[]") as TelefoonKopie[]).filter((t) => t && typeof t.id === "string" && !(t.toestel && db.prepare("SELECT 1 FROM toestellen WHERE id = ? AND dicht_op IS NOT NULL").get(t.toestel))); } catch { return []; }
}
/** De telefoon met de nieuwste kopie waar alles in zit. */
export const besteTelefoon = (l = telefoonKopieen()) => [...l].sort((a, b) => (b.heel ?? 0) - (a.heel ?? 0))[0];
export const telefoonKopieVers = (now = Date.now()) => { const t = besteTelefoon(); return !!t?.heel && now - t.heel < VERS_TELEFOON_MS; };

// ───────── Thuis ─────────

/** Zo oud mag de kopie thuis worden voordat we waarschuwen. */
export const VERS_MS = 7 * DAG;
export interface ThuisBewaard { sinds?: number; gezien?: number; /** Tijdstip van de nieuwste volledige back-up die helemaal is opgehaald. */ backup?: number; bytes?: number;
  /** Hoeveel bestanden er zijn opgehaald, en hoeveel er in de back-up staan. */
  bestanden?: number; totaal?: number;
  /** De nieuwste back-up waarbij ook (vrijwel) alle bestanden binnen waren: zo oud is de kopie thuis echt. */
  heel?: number }
export const leesThuis = (): ThuisBewaard => { try { return JSON.parse(getSetting(THUIS_STAND) || "{}") as ThuisBewaard; } catch { return {}; } };
const sleutels = () => db.prepare("SELECT id FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ? AND scopes = ?").pluck().all(OWNER_ID, getUser(OWNER_ID)?.sessionGen ?? -1, Date.now(), JSON.stringify(["thuiskopie"])) as string[];
export interface ThuisGeldt { aan: boolean; /** Het wachtwoord van de NAS geldt niet meer, bijvoorbeeld na een nieuw wachtwoord van jezelf. */ verlopen: boolean }
export const thuisGeldt = (): ThuisGeldt => { const aan = !!leesThuis().sinds; return { aan, verlopen: aan && !sleutels().length }; };
