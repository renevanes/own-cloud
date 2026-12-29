/**
 * Eén ondertekening voor het hele bedrijf, in de huisstijl: de eigenaar maakt hem één keer, iedereen vult alleen zijn functie en nummer in.
 * De server zet hem onder het bericht als het weggaat, dus boven wat je citeert en overal hetzelfde. Wie hem gebruikt is een instelling met
 * lagen (src/beleid): vrij, klaargezet of verplicht, voor de hele cloud of per groep.
 *
 * Niet onder automatische mail, en niet onder mail uit een ander mailprogramma: dat maakt het bericht zelf.
 */
import crypto from "node:crypto";
import sharp from "sharp";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { setjes } from "../huisstijl/kleur.js";
import { lees as huisstijl } from "../huisstijl/stand.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { alsHtml, alsTekst, metBlok, type Bedrijfsblok, type Beeld, type Eigen } from "./opmaak.js";

export const ONDERTEKENING_FEATURE = "ondertekening-v1", REGEL = "ondertekening";
FEATURES.push(ONDERTEKENING_FEATURE);
registreerInstelling({ id: REGEL, naam: "Ondertekening van het bedrijf", icoon: "handtekening", uitleg: "Onder nieuwe mail komt de ondertekening die je bij Inrichten, Ondertekening maakte.", soort: "aan", standaard: false, strengst: (a, b) => a || b, vak: "mail" });

const SLEUTEL = "ondertekening", eigenSleutel = (vak: number) => `${SLEUTEL}:${vak}`;
registreerVertrek({ id: "ondertekening", naam: "Ondertekening", eigen: true, wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(eigenSleutel(wie)); } });
export const ondertekeningDicht = () => (runtime.featureMissing(ONDERTEKENING_FEATURE) ? "Je servers worden nog bijgewerkt. Een ondertekening maken kan zodra alle dataservers de nieuwste versie draaien." : null);

export const LEEG: Bedrijfsblok = { naam: "", adres: "", telefoon: "", site: "", regel: "", voet: "", logo: "links" };
/** null = de eigenaar heeft er nog geen gemaakt. */
export function bedrijfsblok(): Bedrijfsblok | null { try { const s = getSetting(SLEUTEL); return s ? { ...LEEG, ...JSON.parse(s) } : null; } catch { return null; } }
export const zetBlok = (b: Bedrijfsblok | null) => setSetting(SLEUTEL, b ? JSON.stringify(b) : "");
export function eigenVan(vak: number): Eigen {
  let e: Partial<Eigen> = {}; try { e = JSON.parse(getSetting(eigenSleutel(vak)) || "{}"); } catch { /* dan zoals standaard */ }
  return { naam: getUser(vak)?.name ?? "", functie: "", telefoon: "", groet: vertaalBericht(taalVoor(vak), "Met vriendelijke groet,"), ...e };
}
export const zetEigenRegels = (vak: number, e: Partial<Eigen>) => setSetting(eigenSleutel(vak), JSON.stringify({ ...eigenVan(vak), ...e }));

let klaar: { sleutel: string; png: Buffer; breed: number; hoog: number } | null = null;
/** Als png: niet elk mailprogramma kent webp. Twee keer zo groot als hij te zien is, dan is hij ook op een telefoon scherp. */
async function logo(plek: Bedrijfsblok["logo"]) {
  const l = huisstijl().logo; if (!l || plek === "geen") return null;
  const sleutel = `${plek}:${crypto.createHash("sha256").update(l).digest("hex")}`;
  if (klaar?.sleutel !== sleutel) {
    const [b, h] = plek === "links" ? [96, 96] : [180, 60];
    const { data, info } = await sharp(Buffer.from(l, "base64")).resize(b * 2, h * 2, { fit: "inside", withoutEnlargement: true }).png({ palette: true }).toBuffer({ resolveWithObject: true });
    const deel = Math.min(1, b / info.width, h / info.height); klaar = { sleutel, png: data, breed: Math.round(info.width * deel), hoog: Math.round(info.height * deel) };
  }
  return klaar;
}
const kleur = () => setjes(huisstijl().kleur ?? "#0c6b4e").licht.accent;
/** Hoe hij eruitziet, met het logo erin. Alleen om te laten zien. */
export async function voorbeeld(b: Bedrijfsblok, e: Eigen): Promise<string> {
  const l = await logo(b.logo), beeld: Beeld | null = l && { src: `data:image/png;base64,${l.png.toString("base64")}`, breed: l.breed, hoog: l.hoog };
  return alsHtml(b, e, kleur(), beeld);
}

/** Wat er voor dit postvak geldt; null als er geen is, of als iemand hem voor je uitzette. */
export function voorVak(vak: number): { aan: boolean; vast: boolean } | null {
  if (!bedrijfsblok() || ondertekeningDicht()) return null;
  const g = geldt(REGEL, vak), vast = g.stand === "verplicht";
  return vast && !g.waarde ? null : { aan: !!g.waarde, vast };
}
export interface Ondertekend { text: string; html?: string; beelden: { filename: string; content: Buffer; contentType: string; cid: string }[]; /** Zoals je het schreef, voor als je het terughaalt. */ voor?: { text: string; html?: string; ondertekening: true; cid: string } }
/** Zet hem onder het bericht: als jij dat koos (`wil`), en altijd als het verplicht is. */
export async function onderteken(m: { text: string; html?: string }, vak: number, wil: boolean | undefined): Promise<Ondertekend> {
  const g = voorVak(vak), b = bedrijfsblok();
  if (!g || !b || !(g.vast || wil)) return { ...m, beelden: [] };
  const e = eigenVan(vak), l = await logo(b.logo), cid = crypto.randomUUID() + "@eigen-cloud";
  const uit = metBlok(m, alsTekst(b, e), alsHtml(b, e, kleur(), l && { src: `cid:${cid}`, breed: l.breed, hoog: l.hoog }));
  return { ...uit, beelden: l ? [{ filename: "logo.png", content: l.png, contentType: "image/png", cid }] : [], voor: { ...m, ondertekening: true, cid } };
}
/** Als tekst zoals hij onder een bericht komt (`wil`: iemand laat het vinkje staan), of null als hij er niet onder komt. */
export function onderTekst(vak: number, wil: boolean): string | null {
  const g = voorVak(vak), b = bedrijfsblok();
  return g && b && (g.vast || (g.aan && wil)) ? alsTekst(b, eigenVan(vak)) : null;
}
/** Voor het scherm van iemand zelf en voor een nieuw bericht. */
export async function voorScherm(vak: number) {
  const g = voorVak(vak), b = bedrijfsblok(); if (!g || !b) return null;
  const eigen = eigenVan(vak);
  return { ...g, naam: b.naam, eigen, html: await voorbeeld(b, eigen), tekst: alsTekst(b, eigen) };
}
