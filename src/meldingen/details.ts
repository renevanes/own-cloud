/**
 * Het venster bij een melding: wat er is, of het nog speelt, wat je kunt doen en waar het vandaan komt. De stappen en de knop geeft een
 * onderdeel mee bij het aanmelden van zijn soort (soorten.ts). Gaat een melding over één ding (`direct`), dan is er geen venster: een
 * tik opent dan meteen de mail, de afspraak of de factuur zelf.
 */
import { db, getSetting } from "../db.js";
import { OWNER_ID, storageLimit, storageUsage } from "../users.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { ONDERDELEN, soort, type Nu, type Rij } from "./soorten.js";

export interface Detail {
  onderdeel: string; /** Naam van het onderdeel. */ deel: string; titel: string; tekst: string; gemaakt: number;
  /** Naam en uitleg van deze soort: waarom je dit krijgt. */
  naam: string; uitleg: string;
  doen: string[]; link: string; knop: string; nu: Nu | null;
  /** Dezelfde melding, eerder in de tijd dat we ze bewaren. */
  eerder: { aantal: number; laatst: number } | null;
}

/** Oude meldingen kunnen nog een link hebben die nergens uitkwam. */
export const rechteLink = (link: string) => link.replace(/^\/?#/, "").replace(/^bewaking$/, "instellingen/bewaking");

const gezondheid = (): Record<string, string> => { try { return JSON.parse(getSetting("health_last") ?? "{}"); } catch { return {}; } };
/** Speelt het nog? Voor de soorten uit soorten.ts; een ander onderdeel geeft `nu` mee bij het aanmelden. Gezondheid vraagt het venster zelf op. */
const NU: Record<string, (m: Rij) => Nu | null> = {
  "cloud.opslag": (m) => {
    const max = storageLimit(m.user_id); if (!max) return { klaar: true, tekst: "Er is geen grens meer aan je ruimte." };
    const deel = Math.floor(((storageUsage().get(m.user_id)?.total ?? 0) / max) * 100);
    return deel < 90 ? { klaar: true, tekst: `Je gebruikt nu ${deel} procent. Er is weer ruimte.` } : { klaar: false, tekst: `Je gebruikt nu ${Math.min(100, deel)} procent.` };
  },
  "kosten.tegoed": (m) => {
    const stand = gezondheid()[`credit.${m.sleutel?.split(":")[3]}`];
    return !stand ? null : stand === "ok" ? { klaar: true, tekst: "Er is weer genoeg tegoed." } : { klaar: false, tekst: "Bij de laatste controle was je tegoed nog laag." };
  },
};

/** Null: hier hoort geen venster bij, ga meteen naar de link. */
export function detail(m: Rij): Detail | null {
  const s = soort(m.soort), link = rechteLink(m.link) || s?.naar || "";
  if (!s || (s.direct && link) || m.sleutel?.startsWith("proef:")) return null;
  const taal = taalVoor(m.user_id), zeg = (t: string) => vertaalBericht(taal, t, { los: true });
  let nu: Nu | null = null;
  try { nu = (s.nu ?? NU[s.id])?.(m) ?? null; } catch (e) { console.error(`stand van melding ${s.id}:`, (e as Error).message); }
  // Wie het technisch beheer doet kan niet bij de schermen van de eigenaar waar de stappen naar wijzen.
  const beheer = link === "instellingen/techniek" && m.user_id !== OWNER_ID && s.id !== "veilig.techniek";
  const eerder = db.prepare("SELECT COUNT(*) AS aantal, MAX(gemaakt) AS laatst FROM meldingen WHERE user_id = ? AND soort = ? AND titel = ? AND id < ?").get(m.user_id, m.soort, m.titel, m.id) as { aantal: number; laatst: number };
  return {
    onderdeel: s.onderdeel, deel: zeg(ONDERDELEN[s.onderdeel]), titel: m.titel, tekst: m.tekst, gemaakt: m.gemaakt, naam: zeg(s.naam), uitleg: zeg(s.uitleg),
    doen: beheer ? [zeg("Open Technisch beheer. Daar zie je hoe het nu staat, en wat je kunt doen.")] : (typeof s.doen === "function" ? s.doen(m) : s.doen ?? []).map(zeg), link, knop: link ? zeg(beheer ? "Naar Technisch beheer" : s.knop ?? "Bekijken") : "",
    nu: nu && { ...nu, tekst: zeg(nu.tekst) }, eerder: eerder.aantal ? eerder : null,
  };
}
