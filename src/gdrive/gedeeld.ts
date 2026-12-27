/**
 * Google Drive zonder inloggen: je cloud heeft een eigen leesadres bij Google (een serviceaccount). Iemand deelt in de Drive-app een map met dat
 * adres, als lezer, en wij halen op wat gedeeld is. Meer dan dat kunnen we niet zien. Er komt geen toestemmingsscherm aan te pas.
 *   https://developers.google.com/identity/protocols/oauth2/service-account
 *
 * Wie het leesadres kent, kan er iets mee delen. Daarom telt alleen wat van het Google-account komt dat iemand hier opgaf: `wie`. De sleutel is van
 * wie hem invult en alleen voor diens eigen Drive; een leesadres voor meer mensen samen zou laten zien wat een ander deelt.
 *
 * Alles wat rechtstreeks gedeeld is hangt hier onder TOP. De map waar het bij Google in staat krijgen we niet te zien; dan ontbreekt `parents`.
 * Bij de eerste keer lopen we de gedeelde mappen zelf af: of de gewone lijst ook alles noemt wat dieper zit, belooft Google niet.
 */
import crypto from "node:crypto";
import { fout, registreerKoppeling, veldenVan, type Koppeling, type Rij, type Velden } from "../koppelingen/basis.js";
import { db } from "../db.js";
import { stuur } from "../veiligophalen.js";
import { GOOGLE, inMap, lezer, LEZEN, lijst, veranderd, vraag } from "./google.js";
import { MAP } from "./keuze.js";
import { bijAanmelden, registreerLezer, Verlopen, type DriveDing, type Lijst } from "./lezer.js";

export const GEDEELD = "google-drive-gedeeld";
const TOP = "gedeeld", EXTRA = ",owners(emailAddress),sharingUser(emailAddress)", SAMEN = 40, MARGE = 5 * 60_000;
const GEEN_SLEUTEL = "Dit is geen sleutelbestand van Google. Kies het JSON-bestand dat je bij Sleutels hebt gedownload.";

/** Het sleutelbestand. Alleen het adres en de sleutel tellen; andere adressen uit het bestand gebruiken we niet. */
function account(v: Velden): { mail: string; sleutel: string } {
  let j: { type?: string; client_email?: string; private_key?: string } = {}; try { j = JSON.parse(v.sleutel) as typeof j; } catch { /* hieronder */ }
  if (j?.type !== "service_account" || !j.client_email || !/BEGIN PRIVATE KEY/.test(j.private_key ?? "")) throw fout(GEEN_SLEUTEL);
  return { mail: j.client_email, sleutel: j.private_key! };
}
/** Het adres om mee te delen. */
export const deelAdres = (id: string): string | null => { const r = db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(id, GEDEELD) as Rij | undefined; return r ? account(veldenVan(r)).mail : null; };

const toegangen = new Map<string, { toegang: string; tot: number }>();
/** Een ondertekend verzoek inwisselen voor een toegang van een uur, die alleen Drive mag lezen. */
async function toegang(_id: string, v: Velden): Promise<void> {
  const a = account(v), bij = crypto.createHash("sha256").update(v.sleutel).digest("hex"), er = toegangen.get(bij);
  if (er && er.tot > Date.now()) { v._toegang = er.toegang; return; }
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url"), iat = Math.floor(Date.now() / 1000), kop = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: a.mail, scope: LEZEN, aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 })}`;
  let teken: string; try { teken = crypto.sign("RSA-SHA256", Buffer.from(kop), a.sleutel).toString("base64url"); } catch { throw fout(GEEN_SLEUTEL); }
  const r = await stuur(GOOGLE.token, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${kop}.${teken}` }).toString() });
  let t: { access_token?: string; expires_in?: number } = {}; try { t = JSON.parse(r.data.toString("utf8")) as typeof t; } catch { /* hieronder */ }
  if ([400, 401, 403].includes(r.status)) throw Object.assign(fout("Google kent deze sleutel niet meer. Maak een nieuwe en kies die hier.", 401), { pakket: 401 });
  if (r.status !== 200 || !t.access_token) throw fout("Google is nu niet te bereiken. Probeer het later opnieuw.", 502);
  if (toegangen.size > 100) toegangen.clear();
  toegangen.set(bij, { toegang: t.access_token, tot: Date.now() + (Number(t.expires_in) || 3600) * 1000 - MARGE }); v._toegang = t.access_token;
}

registreerKoppeling({
  id: GEDEELD, soort: "bestanden", naam: "Google Drive", elders: true, alleenJij: true, deels: true, functie: "gdrive-delen-v1",
  uitleg: "Je deelt in Google Drive een map met het leesadres van je cloud. Wat daarin staat of verandert, komt vanzelf hierheen. In Google verandert er niets.",
  velden: [{ id: "wie", naam: "Je Google-adres", voorbeeld: "naam@gmail.com", uitleg: "Alleen wat dit account deelt komt mee." }, { id: "sleutel", naam: "Sleutelbestand", geheim: true }],
  hosts: () => [new URL(GOOGLE.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }), toegang,
  test: async (k) => {
    const wie = k.velden.wie.toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wie)) throw fout("Vul het hele e-mailadres in van je Google-account"); account(k.velden); // eerst: anders lijkt een verkeerd bestand op een storing
    await vraag(k, "about", { fields: "user(emailAddress)" }); return `Google Drive, ${wie}`;
  },
  klaar: (userId, id) => bijAanmelden.klaar(userId, id),
});

type Ding = DriveDing & { owners?: { emailAddress?: string }[]; sharingUser?: { emailAddress?: string } };
/** Zonder map erboven is het rechtstreeks gedeeld. Dat telt alleen als het van het goede account komt. */
function plaats(k: Koppeling, d: Ding): Ding | null {
  if (d.parents?.length) return d;
  const wie = k.velden.wie.toLowerCase(); return [...d.owners ?? [], d.sharingUser].some((u) => u?.emailAddress?.toLowerCase() === wie) ? { ...d, parents: [TOP] } : null;
}
const goed = (k: Koppeling, l: DriveDing[]) => l.flatMap((d) => plaats(k, d) ?? []);
const top = async (k: Koppeling, blad: string | null, mappen = false): Promise<Lijst> => { const r = await lijst(k, blad, { zoek: "sharedWithMe = true", extra: EXTRA, mappen }); return { ...r, dingen: goed(k, r.dingen).filter((d) => !mappen || d.parents![0] === TOP) }; };

/** Waar we zijn bij het aflopen: `nu` = de mappen van dit blad (leeg: wat rechtstreeks gedeeld is), `rij` = wat nog moet. */
interface Loop { nu: string[]; rij: string[]; blad: string | null }
async function alles(k: Koppeling, waar: string | null): Promise<Lijst> {
  let l: Loop; try { l = waar ? JSON.parse(waar) as Loop : { nu: [], rij: [], blad: null }; } catch { throw new Verlopen(); }
  const r = l.nu.length ? await lijst(k, l.blad, { zoek: `(${l.nu.map(inMap).join(" or ")})` }) : await top(k, l.blad);
  // Een map die zelf ook nog eens apart gedeeld is, komt langs via de map erboven.
  const rij = [...l.rij, ...r.dingen.filter((d) => d.mimeType === MAP && (l.nu.length || d.parents![0] === TOP)).map((d) => d.id)];
  if (r.blad) return { dingen: r.dingen, blad: JSON.stringify({ nu: l.nu, rij, blad: r.blad } satisfies Loop) };
  return { dingen: r.dingen, blad: rij.length ? JSON.stringify({ nu: rij.slice(0, SAMEN), rij: rij.slice(SAMEN), blad: null } satisfies Loop) : null };
}

registreerLezer(GEDEELD, {
  ...lezer, bij: "google-drive", functie: "gdrive-delen-v1", wortel: async () => TOP,
  lijst: (k, blad, o = {}) => (o.in === TOP ? top(k, blad, o.mappen) : o.in ? lijst(k, blad, o) : alles(k, blad)),
  async veranderd(k, token) { const r = await veranderd(k, token, EXTRA); return { ...r, lijst: r.lijst.flatMap((v) => { if (!v.file || v.removed) return [v]; const file = plaats(k, v.file); return file ? [{ ...v, file }] : []; }) }; },
});
