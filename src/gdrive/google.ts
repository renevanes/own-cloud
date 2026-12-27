/**
 * Google Drive lezen (Drive API v3). We vragen alleen leesrechten: in Google kan hiermee niets veranderen of verdwijnen.
 * Wie dit gebruikt, maakt bij Google een eigen project met een eigen Client ID. Zo hoeft er niets langs een ander en is de controle die
 * Google van openbare apps eist niet nodig. Kiest iemand daar "Extern" en "Testen", dan vervalt de aanmelding na zeven dagen.
 */
import type { Readable } from "node:stream";
import { alsBestand, MAP } from "./keuze.js";
import { bijAanmelden, Later, leesFout, netwerk, registreerLezer, Verlopen, wachttijd, type DriveDing, type Lijst, type Verandering } from "./lezer.js";
import { fout, registreerKoppeling, type Koppeling } from "../koppelingen/basis.js";

/** Alleen de test zet hier een nagebootste Google neer. */
export const GOOGLE = { aanmelden: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", info: "https://oauth2.googleapis.com/tokeninfo", basis: "https://www.googleapis.com", mensen: "https://people.googleapis.com", taken: "https://tasks.googleapis.com" };
export const LEZEN = "https://www.googleapis.com/auth/drive.readonly";
const WIE = "Google";

registreerKoppeling({
  id: "google-drive", soort: "bestanden", naam: "Google Drive", site: "https://console.cloud.google.com/auth/overview", alleenJij: true,
  uitleg: "Nieuwe en gewijzigde bestanden uit Google Drive komen vanzelf in je cloud. In Google verandert er niets. Je geeft alleen toestemming om te lezen.",
  stappen: [
    "Maak bij Google Cloud een nieuw project. De naam mag je zelf kiezen.",
    "Zoek daar op Google Drive API en zet die aan.",
    "Open Google Auth Platform en kies als doelgroep Persoonlijk, of Intern bij een bedrijfsaccount. Kies niet Extern: dan stopt het na zeven dagen.",
    "Maak bij Clients een client van het soort Webapplicatie. Plak daar het adres voor de app dat hieronder staat, bij de toegestane omleidings-URI's.",
    "Vul de Client ID en het Client secret hieronder in.",
  ],
  velden: [{ id: "id", naam: "Client ID", voorbeeld: "1234-abcd.apps.googleusercontent.com" }, { id: "geheim", naam: "Client secret", geheim: true }],
  hosts: () => [new URL(GOOGLE.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  // Zonder offline en consent geeft Google geen toegang die blijft werken.
  oauth: () => ({ aanmelden: GOOGLE.aanmelden, token: GOOGLE.token, extra: { scope: LEZEN, access_type: "offline", prompt: "consent" } }),
  test: async (k) => `Google Drive, ${(await vraag<{ user?: { emailAddress?: string } }>(k, "about", { fields: "user(emailAddress)" })).user?.emailAddress ?? ""}`.replace(/, $/, ""),
  klaar: (userId, id) => bijAanmelden.klaar(userId, id),
});

function weiger(status: number, tekst: string, kop: Record<string, string>): never {
  let reden = ""; try { const e = (JSON.parse(tekst) as { error?: { errors?: { reason?: string }[]; status?: string } }).error; reden = e?.errors?.[0]?.reason ?? e?.status ?? ""; } catch { /* dan alleen het nummer */ }
  if (status === 429 || status >= 500 || /rateLimit|quota/i.test(reden)) throw new Later(wachttijd(kop), WIE);
  const zin = status === 401 ? "De aanmelding geldt niet meer. Meld je opnieuw aan."
    : /accessNotConfigured|SERVICE_DISABLED/.test(reden) ? "De Google Drive API staat nog niet aan in je project bij Google. Zet hem daar aan en probeer het over een paar minuten opnieuw."
    : /insufficient/i.test(reden) ? "Google gaf geen toestemming om je Drive te lezen. Meld je opnieuw aan en zet het vinkje bij Google Drive."
    : /exportSizeLimit/.test(reden) ? "Google geeft documenten boven 10 MB niet door. Download dit document zelf bij Google, of haal het met Takeout op."
    : /cannotDownloadAbusive/.test(reden) ? "Google noemt dit bestand onveilig en geeft het niet door."
    : status === 404 ? "Dit staat niet meer in Google Drive." : status === 403 ? "Google laat dit niet toe." : `Google gaf een fout (${status}).`;
  throw Object.assign(fout(zin, status === 401 ? 401 : 502), { google: status, reden });
}
export async function vraag<T>(k: Koppeling, pad: string, zoek: Record<string, string>): Promise<T> {
  let r; try { r = await k.haal(`${GOOGLE.basis}/drive/v3/${pad}?${new URLSearchParams(zoek)}`, { max: 32 * 1024 ** 2, tijd: 60_000 }); } catch (e) { throw netwerk(e, WIE); }
  if (!r.ok) weiger(r.status, r.tekst, r.kop);
  return r.json<T>();
}

const VELDEN = "id,name,mimeType,parents,size,modifiedTime,viewedByMeTime,sha256Checksum,trashed,capabilities(canDownload)";
const nummer = (id: string) => encodeURIComponent(id);

const wortel = async (k: Koppeling) => (await vraag<{ id: string }>(k, "files/root", { fields: "id" })).id;
const beginToken = async (k: Koppeling) => (await vraag<{ startPageToken: string }>(k, "changes/startPageToken", {})).startPageToken;
/** Een blad van de lijst. Met `in` alleen wat in die map staat; `mappen` = alleen mappen. */
async function lijst(k: Koppeling, blad: string | null, o: { in?: string; mappen?: boolean } = {}): Promise<Lijst> {
  const q = ["trashed = false", ...(o.in ? [`'${o.in.replace(/[\\']/g, "\\$&")}' in parents`] : []), ...(o.mappen ? [`mimeType = '${MAP}'`] : [])].join(" and ");
  try {
    const r = await vraag<{ files?: DriveDing[]; nextPageToken?: string }>(k, "files", { q, pageSize: "1000", spaces: "drive", fields: `nextPageToken,files(${VELDEN})`, ...(o.mappen ? { orderBy: "name_natural" } : {}), ...(blad ? { pageToken: blad } : {}) });
    return { dingen: r.files ?? [], blad: r.nextPageToken ?? null };
  } catch (e) { throw blad && (e as { google?: number }).google === 400 ? new Verlopen() : e; }
}
async function veranderd(k: Koppeling, token: string): Promise<{ lijst: Verandering[]; verder: string | null; volgende: string | null }> {
  try {
    const r = await vraag<{ changes?: Verandering[]; nextPageToken?: string; newStartPageToken?: string }>(k, "changes", { pageToken: token, pageSize: "1000", spaces: "drive", includeRemoved: "true", fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${VELDEN}))` });
    return { lijst: r.changes ?? [], verder: r.nextPageToken ?? null, volgende: r.newStartPageToken ?? null };
  } catch (e) { throw [400, 404, 410].includes((e as { google?: number }).google ?? 0) ? new Verlopen() : e; }
}
/** De inhoud. Van een document van Google zelf wordt het een Word-, Excel- of PowerPoint-bestand. */
async function inhoud(k: Koppeling, d: { drive_id: string; soort: string }): Promise<Readable> {
  const als = alsBestand(d.soort), pad = `${GOOGLE.basis}/drive/v3/files/${nummer(d.drive_id)}`;
  let r; try { r = await k.stroom(als ? `${pad}/export?${new URLSearchParams({ mimeType: als[0] })}` : `${pad}?alt=media`); } catch (e) { throw netwerk(e, WIE); }
  if (r.status === 200) return r.inhoud;
  weiger(r.status, await leesFout(r.inhoud), r.kop);
}

const lezer = { naam: "Google Drive", merk: "Google", soort: "cloud.googledrive", scherm: "googledrive", functie: "gdrive-v1", export: true, wortel, beginToken, lijst, veranderd, inhoud };
registreerLezer("google-drive", lezer);
// Hetzelfde, maar de toegang komt van een script in het eigen Google-account (script.ts).
registreerLezer("google-drive-script", { ...lezer, bij: "google-drive", functie: "gdrive-script-v1" });
