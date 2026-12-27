/**
 * OneDrive lezen (Microsoft Graph v1.0), van een privéaccount of van je werk. We vragen alleen Files.Read: hiermee kan bij Microsoft niets
 * veranderen of verdwijnen, en alleen je eigen OneDrive is te lezen, niet wat anderen met je delen.
 *   https://learn.microsoft.com/en-us/graph/api/driveitem-delta
 *   https://learn.microsoft.com/en-us/graph/api/driveitem-get-content
 * Wie dit gebruikt, registreert bij Microsoft een eigen app, net als bij Google Drive.
 *
 * Downloaden: nu verwijst Microsoft door naar een tijdelijk adres waar je geen sleutel bij mag sturen. Vanaf 1 april 2027 komt de inhoud
 * meteen terug (devblogs.microsoft.com/microsoft365dev, "Pre-authenticated URLs are retiring"). Beide werken hier.
 */
import { stuurStroom, veiligAdres } from "../veiligophalen.js";
import { MAP, PAKKET } from "./keuze.js";
import { bijAanmelden, gelukt, Later, leesFout, netwerk, registreerLezer, stukKop, Verlopen, wachttijd, type DriveDing, type Lijst, type Verandering } from "./lezer.js";
import { fout, registreerKoppeling, type Inhoud, type Koppeling } from "../koppelingen/basis.js";

/** Alleen de test zet hier een nagebootste Microsoft neer. */
export const MICROSOFT = { aanmelden: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token", basis: "https://graph.microsoft.com" };
export const LEZEN = "https://graph.microsoft.com/Files.Read offline_access";
export const ONEDRIVE_FEATURE = "onedrive-v1";
const WIE = "Microsoft";

/** De app die iemand bij Microsoft registreert: dezelfde voor OneDrive en voor je agenda (bijhouden/microsoft.ts). */
export const MICROSOFT_APP = {
  familie: "microsoft", site: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
  stappen: [
    "Open App-registraties bij Microsoft Entra en maak een nieuwe registratie. Lukt dat niet met je privéaccount, maak dan eerst een gratis Azure-account.",
    "Kies bij de accounttypen de keuze met alle organisaties én persoonlijke Microsoft-accounts.",
    "Kies bij de omleidings-URI voor Web en plak daar het adres voor de app dat hieronder staat.",
    "Maak bij Certificaten en geheimen een nieuw clientgeheim, zo lang mogelijk geldig. Loopt het af, dan vraagt je cloud om een nieuw.",
    "Vul de toepassings-ID en de waarde van het clientgeheim hieronder in. Bij een account van je werk moet de beheerder daar soms eerst akkoord geven.",
  ],
  velden: [{ id: "id", naam: "Toepassings-ID (client)", voorbeeld: "11111111-2222-3333-4444-555555555555" }, { id: "geheim", naam: "Waarde van het clientgeheim", geheim: true }],
};
registreerKoppeling({
  ...MICROSOFT_APP, id: "onedrive", soort: "bestanden", naam: "OneDrive", alleenJij: true,
  uitleg: "Nieuwe en gewijzigde bestanden uit OneDrive komen vanzelf in je cloud. Bij Microsoft verandert er niets. Je geeft alleen toestemming om te lezen.",
  hosts: () => [new URL(MICROSOFT.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  oauth: () => ({ aanmelden: MICROSOFT.aanmelden, token: MICROSOFT.token, extra: { scope: LEZEN, prompt: "select_account" } }),
  test: async (k) => { const u = (await vraag<{ owner?: { user?: { email?: string; displayName?: string } } }>(k, `${V1}/me/drive?$select=id,driveType,owner`)).owner?.user; return `OneDrive, ${u?.email || u?.displayName || ""}`.replace(/, $/, ""); },
  klaar: (userId, id) => bijAanmelden.klaar(userId, id),
});

function weiger(status: number, tekst: string, kop: Record<string, string>): never {
  let reden = ""; try { reden = (JSON.parse(tekst) as { error?: { code?: string } }).error?.code ?? ""; } catch { /* dan alleen het nummer */ }
  if (status === 429 || status === 509 || status >= 500 || /activityLimitReached|serviceNotAvailable/i.test(reden)) throw new Later(wachttijd(kop), WIE);
  if (status === 410 || /^resync/i.test(reden)) throw new Verlopen();
  const zin = status === 401 ? "De aanmelding geldt niet meer. Meld je opnieuw aan."
    : /mysite|resourceNotFound/i.test(reden) || /mysite not found/i.test(tekst) ? "Bij dit account hoort geen OneDrive."
    : /malware|virus/i.test(reden) ? "Microsoft noemt dit bestand onveilig en geeft het niet door."
    : status === 404 ? "Dit staat niet meer in OneDrive." : status === 403 ? "Microsoft laat dit niet toe. Bij een account van je werk moet de beheerder misschien eerst akkoord geven." : `Microsoft gaf een fout (${status}).`;
  throw Object.assign(fout(zin, status === 401 ? 401 : 502), { microsoft: status, reden });
}
const V1 = "/v1.0", VELDEN = "$select=id,name,size,parentReference,folder,file,package,remoteItem,deleted,malware,root,fileSystemInfo,lastModifiedDateTime&$top=1000";
/** Een pad, of het hele adres van een volgend blad dat Microsoft gaf. Naar een ander adres dan Graph gaat het nooit (hosts). */
async function vraag<T>(k: Koppeling, pad: string): Promise<T> {
  let r; try { r = await k.haal(pad.startsWith("/") ? MICROSOFT.basis + pad : pad, { max: 32 * 1024 ** 2, tijd: 60_000 }); } catch (e) { throw netwerk(e, WIE); }
  if (!r.ok) weiger(r.status, r.tekst, r.kop);
  return r.json<T>();
}

interface Item {
  id: string; name?: string; size?: number; parentReference?: { id?: string }; folder?: object; package?: object; remoteItem?: object; deleted?: object; malware?: object; root?: object;
  file?: { mimeType?: string; hashes?: { quickXorHash?: string } }; fileSystemInfo?: { lastModifiedDateTime?: string }; lastModifiedDateTime?: string;
}
interface Blad { value?: Item[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string }
/** OneNote-blokken en snelkoppelingen naar iets van een ander hebben geen inhoud die we kunnen ophalen. */
const soort = (i: Item) => (i.package || i.remoteItem ? PAKKET : i.folder ? MAP : i.file?.mimeType || "application/octet-stream");
function ding(i: Item): DriveDing {
  const tijd = i.fileSystemInfo?.lastModifiedDateTime ?? i.lastModifiedDateTime;
  // De quickXorHash is de enige vingerafdruk die elk soort account geeft. De cTag laat een werkaccount hier weg.
  return { id: i.id, name: i.name ?? "", mimeType: soort(i), parents: i.parentReference?.id ? [i.parentReference.id] : undefined, size: i.size, modifiedTime: tijd, versie: i.file?.hashes?.quickXorHash ?? `${i.size ?? 0}-${tijd ?? ""}`, capabilities: { canDownload: !i.malware } };
}
/** Microsoft kan hetzelfde vaker noemen; de laatste keer telt. */
const laatste = (items: Item[]) => [...new Map(items.filter((i) => !i.root).map((i) => [i.id, i])).values()];

async function lijst(k: Koppeling, blad: string | null, o: { in?: string; mappen?: boolean } = {}): Promise<Lijst> {
  const r = await vraag<Blad>(k, blad ?? (o.in ? `${V1}/me/drive/items/${encodeURIComponent(o.in)}/children?${VELDEN}` : `${V1}/me/drive/root/delta?${VELDEN}`));
  return { dingen: laatste(r.value ?? []).filter((i) => !i.deleted).map(ding).filter((d) => !o.mappen || d.mimeType === MAP), blad: r["@odata.nextLink"] ?? null };
}
async function veranderd(k: Koppeling, token: string): Promise<{ lijst: Verandering[]; verder: string | null; volgende: string | null }> {
  let r: Blad; try { r = await vraag<Blad>(k, token); } catch (e) { throw (e as { microsoft?: number }).microsoft === 400 ? new Verlopen() : e; }
  return { lijst: laatste(r.value ?? []).map((i) => (i.deleted ? { fileId: i.id, removed: true } : { fileId: i.id, file: ding(i) })), verder: r["@odata.nextLink"] ?? null, volgende: r["@odata.deltaLink"] ?? null };
}
async function inhoud(k: Koppeling, d: { drive_id: string }, bereik?: string): Promise<Inhoud> {
  let r; try { r = await k.stroom(`${MICROSOFT.basis}${V1}/me/drive/items/${encodeURIComponent(d.drive_id)}/content`, stukKop(bereik)); } catch (e) { throw netwerk(e, WIE); }
  if (gelukt(r.status, bereik)) return r;
  const naar = r.status >= 300 && r.status < 400 ? r.kop.location : undefined;
  if (!naar) weiger(r.status, await leesFout(r.inhoud), r.kop);
  r.inhoud.destroy();
  // Een tijdelijk adres waar de toestemming al in zit: onze sleutel gaat er nooit heen.
  let s; try { s = await stuurStroom(veiligAdres(naar).href, { kop: stukKop(bereik) }); } catch (e) { throw netwerk(e, WIE); }
  if (gelukt(s.status, bereik)) return s;
  s.inhoud.destroy();
  if (s.status === 429 || s.status >= 500) throw new Later(wachttijd(s.kop), WIE);
  throw fout("Microsoft gaf dit bestand niet door. We proberen het later opnieuw.", 502);
}

const openDaar = async (k: Koppeling, d: { drive_id: string }) => (await vraag<{ webUrl?: string }>(k, `${V1}/me/drive/items/${encodeURIComponent(d.drive_id)}?$select=webUrl`)).webUrl ?? null;

registreerLezer("onedrive", {
  naam: "OneDrive", merk: "OneDrive", soort: "cloud.onedrive", scherm: "onedrive", functie: ONEDRIVE_FEATURE, export: false,
  wortel: async (k) => (await vraag<{ id: string }>(k, `${V1}/me/drive/root?$select=id`)).id,
  beginToken: async (k) => { const l = (await vraag<Blad>(k, `${V1}/me/drive/root/delta?token=latest&${VELDEN}`))["@odata.deltaLink"]; if (!l) throw new Later(300, WIE); return l; },
  lijst, veranderd, inhoud, openDaar,
});
