/**
 * De toegang tot een heel bedrijf bij Microsoft 365, om het over te zetten. De beheerder van het bedrijf geeft één keer akkoord; daarna haalt de
 * cloud zelf steeds een toegang van een uur, zonder dat er iemand voor hoeft in te loggen.
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow
 *
 * Er zijn twee soorten koppelingen:
 *   BEDRIJF   van de eigenaar. Hierin zit de toegang: via de aanbieder (viadienst.ts), of met een eigen aanmelding bij Microsoft.
 *   PERSOON   van ieder die meekomt, en van een groep bij een gedeelde schijf. Hierin staat alleen om wie het gaat. Zo lezen OneDrive en de
 *             agenda's precies zoals bij iemand die zelf inlogt, op het eigen scherm van die persoon.
 * Niemand maakt ze bij Koppelingen: daar zou iemand de gegevens van een collega kunnen invullen.
 */
import { stuur } from "../veiligophalen.js";
import { registreerLezer as registreerAgenda } from "../bijhouden/lezer.js";
import { outlook } from "../bijhouden/microsoft.js";
import { db } from "../db.js";
import { Later, registreerLezer as registreerBestanden } from "../gdrive/lezer.js";
import { MICROSOFT, onedrive } from "../gdrive/onedrive.js";
import { fout, registreerKoppeling, veldenVan, type Rij, type Velden } from "../koppelingen/basis.js";
import { BEDRIJF_OVER, vraagDienst } from "./viadienst.js";

export const BEDRIJF = "microsoft-bedrijf", PERSOON = "microsoft-bedrijf-persoon";
/** Alleen de test zet hier een nagebootste Microsoft neer. */
export const INLOG = { basis: "https://login.microsoftonline.com" };
const MARGE = 5 * 60_000;
const tokens = new Map<string, { toegang: string; tot: number }>();
export const vergeet = (id: string) => { tokens.delete(id); };
/** De toestemming geldt niet (meer): hier moet de eigenaar iets doen. */
const dicht = (zin: string) => Object.assign(fout(zin, 401), { pakket: 401 });

/** Wat er mis is, in gewone taal. De nummers staan op learn.microsoft.com/entra/identity-platform/reference-error-codes. */
function reden(b: { error?: string; error_codes?: number[] }): string {
  const heeft = (...n: number[]) => n.some((x) => b.error_codes?.includes(x));
  if (heeft(7000215, 7000222)) return "Het geheim van de aanmelding bij Microsoft klopt niet of is verlopen. Maak daar een nieuw geheim en vul het hier in.";
  if (heeft(90002, 900023)) return "Microsoft kent dit bedrijf niet. Kijk het nummer van de organisatie na.";
  if (heeft(700016, 7000229, 65001)) return "De beheerder van je bedrijf heeft bij Microsoft geen akkoord gegeven, of het weer ingetrokken.";
  return "Microsoft neemt de aanmelding van dit bedrijf niet meer aan. Geef opnieuw akkoord.";
}
/** Een toegang van een uur voor het hele bedrijf. Alleen in het geheugen. */
async function bedrijf(id: string, v: Velden): Promise<string> {
  const er = tokens.get(id); if (er && er.tot > Date.now()) return er.toegang;
  let status: number, b: { access_token?: string; expires_in?: number; error?: string; error_codes?: number[] };
  if (v._via === "dienst") {
    const r = await vraagDienst("toegang"); if (r.status === 404 || r.status === 403) throw dicht("Je aanbieder heeft deze toestemming niet meer. Laat de beheerder van je bedrijf opnieuw akkoord geven.");
    if (r.status !== 200 || typeof r.b.status !== "number") throw new Later(300, "Je aanbieder");
    status = r.b.status; b = (r.b.antwoord ?? {}) as typeof b;
  } else {
    const r = await stuur(`${INLOG.basis}/${encodeURIComponent(v.tenant)}/oauth2/v2.0/token`, { methode: "POST", kop: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ grant_type: "client_credentials", client_id: v.id, client_secret: v.geheim, scope: "https://graph.microsoft.com/.default" }).toString() });
    status = r.status; try { b = JSON.parse(r.data.toString("utf8")) as typeof b; } catch { b = {}; }
  }
  if (status >= 400 && status < 500 && status !== 429) throw dicht(reden(b));
  if (status !== 200 || !b.access_token) throw new Later(300, "Microsoft");
  tokens.set(id, { toegang: b.access_token, tot: Date.now() + (Number(b.expires_in) || 3600) * 1000 - MARGE }); return b.access_token;
}
const NIET_HIER = "Dit stel je in bij Een bedrijf overzetten.";
const gemeen = { soort: "bestanden" as const, elders: true, doorEigenaar: true, alleenJij: true, deels: true, functie: BEDRIJF_OVER, velden: [], hosts: () => [new URL(MICROSOFT.basis).hostname], kop: (v: Velden) => ({ Authorization: `Bearer ${v._toegang}` }) };

registreerKoppeling({
  ...gemeen, id: BEDRIJF, naam: "Microsoft 365 van je bedrijf", uitleg: "Zet de mail, agenda's en bestanden van je hele bedrijf over. Alleen om te lezen.",
  toegang: async (id, v) => { v._toegang = await bedrijf(id, v); }, geweigerd: (_v, id) => vergeet(id), test: async (k) => { if (!k.velden._via && !k.velden.tenant) throw fout(NIET_HIER); await bedrijf(k.id, k.velden); },
});
/** Alleen de eigenaar vult een bedrijf in; wie bij welk account hoort staat hier vast en is niet te wijzigen. */
async function namens(_id: string, v: Velden) {
  const r = v.bedrijf && db.prepare("SELECT * FROM koppelingen WHERE id = ? AND dienst = ?").get(v.bedrijf, BEDRIJF) as Rij | undefined;
  if (!r || !(v.gebruiker || v.schijf)) throw fout(NIET_HIER, 409);
  // De eigenaar krijgt er bericht van (index.ts). Voor deze persoon wacht het alleen even.
  if (r.fout) throw new Later(600, "Microsoft");
  try { v._toegang = await bedrijf(r.id, veldenVan(r)); } catch (e) { throw e instanceof Later ? e : new Later(600, "Microsoft"); }
}
registreerKoppeling({
  ...gemeen, id: PERSOON, naam: "Microsoft 365 van je bedrijf", uitleg: "Je agenda's, contacten, taken en bestanden komen vanzelf mee nu je bedrijf overstapt.",
  toegang: namens, geweigerd: (v) => vergeet(v.bedrijf), test: async (k) => { await namens(k.id, k.velden); },
});
registreerBestanden(PERSOON, { ...onedrive, bij: "onedrive", functie: BEDRIJF_OVER, vooraf: true });
registreerAgenda(PERSOON, { ...outlook, vooraf: true });
