/**
 * Dropbox lezen (HTTP API v2). We vragen alleen leesrechten: bij Dropbox kan hiermee niets veranderen of verdwijnen.
 *   https://www.dropbox.com/developers/documentation/http/documentation (files/list_folder, files/download, files/export)
 *   https://docs.dropboxapi.com/dropbox-api/docs/oauth
 * Wie dit gebruikt, maakt bij Dropbox een eigen app, net als bij OneDrive. Zo'n app hoeft voor eigen gebruik niet gekeurd te worden.
 *
 * Dropbox denkt in plekken: een wijziging zegt wat er nu op een plek staat, of dat die plek leeg is, en noemt nooit in welke map (met welk
 * nummer) dat is. De plek zoeken we dus zelf op in wat we al kenden. Elk bestand en elke map heeft wel een eigen nummer, dat bij hernoemen
 * en verplaatsen gelijk blijft. Komt er op dezelfde plek iets met een nieuw nummer (weggegooid en opnieuw neergezet), dan geven we het
 * oude nummer door als `was`, zodat het hier hetzelfde bestand blijft.
 */
import { db } from "../db.js";
import { fout, registreerKoppeling, type Inhoud, type Koppeling } from "../koppelingen/basis.js";
import { MAP, PAKKET, soortVoor } from "./keuze.js";
import { bijAanmelden, gelukt, Later, leesFout, netwerk, OPSLAG, registreerLezer, stukKop, Verlopen, wachttijd, type DriveDing, type Lijst, type Verandering } from "./lezer.js";

/** Alleen de test zet hier een nagebootste Dropbox neer. */
export const DROPBOX = { aanmelden: "https://www.dropbox.com/oauth2/authorize", token: "https://api.dropboxapi.com/oauth2/token", basis: "https://api.dropboxapi.com", inhoud: "https://content.dropboxapi.com" };
export const LEZEN = "account_info.read files.metadata.read files.content.read";
export const DROPBOX_FEATURE = "dropbox-v1";
const WIE = "Dropbox", WORTEL = "/";

registreerKoppeling({
  id: "dropbox", soort: "bestanden", naam: WIE, site: "https://www.dropbox.com/developers/apps/create", alleenJij: true,
  uitleg: "Nieuwe en gewijzigde bestanden uit Dropbox komen vanzelf in je cloud. Bij Dropbox verandert er niets. Je geeft alleen toestemming om te lezen. Van een werkaccount komt je eigen map mee, de teammappen niet.",
  stappen: [
    "Maak bij Dropbox een app: kies Scoped access en Full Dropbox, en geef hem een naam, zoals Eigen Cloud met je eigen naam erachter.",
    "Plak bij Settings, onder Redirect URIs, het adres voor de app dat hieronder staat en kies Add.",
    "Zet bij Permissions een vinkje bij files.metadata.read en files.content.read, en kies Submit. Doe dit voordat je je aanmeldt.",
    "Vul de App key en het App secret van Settings hieronder in.",
  ],
  velden: [{ id: "id", naam: "App key" }, { id: "geheim", naam: "App secret", geheim: true }],
  hosts: () => [new URL(DROPBOX.basis).hostname, new URL(DROPBOX.inhoud).hostname], kop: (v) => ({ Authorization: `Bearer ${v._toegang}` }),
  oauth: () => ({ aanmelden: DROPBOX.aanmelden, token: DROPBOX.token, extra: { scope: LEZEN, token_access_type: "offline" } }),
  async test(k) {
    // Wie de vinkjes vergeet, kan zich wel aanmelden maar niets lezen. Dat hoor je dan meteen.
    await vraag(k, "files/list_folder/get_latest_cursor", ALLES); const r = await k.haal(`${DROPBOX.inhoud}/2/files/download?arg=${encodeURIComponent('{"path":"/eigen-cloud-proef"}')}`); if (r.status === 401) weiger(r.status, r.tekst, r.kop);
    return `${WIE}, ${(await vraag<{ email?: string }>(k, "users/get_current_account", null)).email ?? ""}`.replace(/, $/, "");
  },
  klaar: (userId, id) => bijAanmelden.klaar(userId, id),
});

function weiger(status: number, tekst: string, kop: Record<string, string>): never {
  let reden = ""; try { reden = (JSON.parse(tekst) as { error_summary?: string }).error_summary ?? ""; } catch { /* dan alleen het nummer */ }
  if (status === 429 || status >= 500) throw new Later(wachttijd(kop), WIE);
  // Bij 400 is de plek waar we gebleven waren niet meer te lezen.
  if ((status === 409 && /^reset/.test(reden)) || (status === 400 && /cursor/i.test(tekst))) throw new Verlopen();
  const zin = /missing_scope/.test(reden) ? "Je app bij Dropbox mag nog niet lezen. Zet bij Permissions de vinkjes aan en meld je opnieuw aan."
    : status === 401 ? "De aanmelding geldt niet meer. Meld je opnieuw aan."
    : /not_found/.test(reden) ? "Dit staat niet meer in Dropbox."
    : /restricted_content/.test(reden) ? "Dropbox geeft dit bestand niet door, om de rechten van een ander."
    : /unsupported|non_exportable|not_file/.test(reden) ? "Dropbox kan hier geen bestand van maken."
    : status === 403 ? "Dropbox laat dit niet toe. Bij een account van je werk moet de beheerder misschien eerst akkoord geven." : `Dropbox gaf een fout (${status}).`;
  throw Object.assign(fout(zin, status === 401 ? 401 : 502), { reden });
}
async function vraag<T>(k: Koppeling, wat: string, json: unknown): Promise<T> {
  let r; try { r = await k.haal(`${DROPBOX.basis}/2/${wat}`, { json, max: 32 * 1024 ** 2, tijd: 60_000 }); } catch (e) { throw netwerk(e, WIE); }
  if (!r.ok) weiger(r.status, r.tekst, r.kop);
  return r.json<T>();
}

interface Item {
  ".tag": "file" | "folder" | "deleted"; id?: string; name: string; path_lower?: string; size?: number; rev?: string; content_hash?: string; client_modified?: string; server_modified?: string;
  /** Een document van Paper of Google heeft geen eigen bestand; Dropbox maakt er een van. */
  is_downloadable?: boolean; export_info?: { export_as?: string; export_options?: string[] };
}
interface Blad { entries: Item[]; cursor: string; has_more: boolean }
const ALLES = { path: "", recursive: true, include_non_downloadable_files: true };
/** Paper kan op meer manieren; markdown is hier te openen en te bewerken. */
const soort = (i: Item) => (i[".tag"] === "folder" ? MAP : i.is_downloadable === false ? [i.export_info?.export_as, ...i.export_info?.export_options ?? []].map((f) => soortVoor(f ?? "")).find((s) => s) ?? PAKKET : "application/octet-stream");
const ding = (i: Item, ouder: string | null): DriveDing => ({ id: i.id!, name: i.name, mimeType: soort(i), parents: ouder ? [ouder] : undefined, size: i.size, modifiedTime: i.client_modified ?? i.server_modified, versie: i[".tag"] === "folder" ? "" : i.is_downloadable === false ? i.rev : i.content_hash ?? i.rev });

// ───────── Van plek naar nummer ─────────

interface Ding { id: string; map: boolean; weg: boolean }
const boven = (plek: string) => plek.slice(0, plek.lastIndexOf("/")), laatste = (plek: string) => plek.slice(plek.lastIndexOf("/") + 1);
/** Wat er op een plek staat: eerst wat dit blad ervan zei, anders wat we al kenden. */
class Plekken {
  private nu = new Map<string, Ding | null>(); private waar = new Map<string, string>(); private kinderen = new Map<string, Map<string, Ding>>();
  constructor(private k: Koppeling) {}
  private inMap(ouder: string) {
    let m = this.kinderen.get(ouder); if (m) return m;
    // Staat er meer op dezelfde plek, dan telt wat er nog is en het laatst gezien werd.
    m = new Map((db.prepare("SELECT drive_id, naam, is_map, weg FROM gdrive_ding WHERE koppeling_id = ? AND ouder = ? ORDER BY weg DESC, pas").all(this.k.id, ouder) as { drive_id: string; naam: string; is_map: number; weg: number }[])
      .map((r) => [r.naam.toLowerCase(), { id: r.drive_id, map: !!r.is_map, weg: !!r.weg }]));
    this.kinderen.set(ouder, m); return m;
  }
  /**
   * `net` = ook wat op dit blad net weg is. Een map mag dan ook langer weg zijn. Een bestand niet: dat is hier bewaard gebleven, en iets
   * nieuws met dezelfde naam mag er niet voor in de plaats komen.
   */
  op(plek: string, net = false): Ding | undefined {
    if (!plek) return { id: WORTEL, map: true, weg: false };
    const er = this.nu.get(plek); if (er) return er; if (er === null && !net) return undefined;
    const ouder = this.op(boven(plek), net), d = ouder?.map ? this.inMap(ouder.id).get(laatste(plek)) : undefined;
    // Op dit blad al ergens anders gezien: dan staat het hier niet meer.
    return d && (!d.weg || (net && d.map)) && !this.waar.has(d.id) ? d : undefined;
  }
  /** `was`: dit had eerst dit nummer; wat erin zit hoort er nog steeds bij. */
  zet(plek: string, d: Ding, voorheen?: string) { if (voorheen && d.map) this.kinderen.set(d.id, this.inMap(voorheen)); const was = this.waar.get(d.id); if (was && was !== plek) this.nu.set(was, null); this.nu.set(plek, d); this.waar.set(d.id, plek); }
  /** Deze plek is leeg, en alles eronder ook. Geeft de nummers van wat er stond. */
  leeg(plek: string): string[] {
    const uit = new Set<string>(), d = this.op(plek);
    const langs = (id: string, map: boolean) => { if (uit.has(id)) return; uit.add(id); if (map) for (const x of this.inMap(id).values()) if (!x.weg && !this.waar.has(x.id)) langs(x.id, x.map); };
    if (d) langs(d.id, d.map);
    for (const [p, x] of this.nu) if (x && p.startsWith(`${plek}/`)) { langs(x.id, x.map); this.nu.set(p, null); this.waar.delete(x.id); }
    if (d) this.waar.delete(d.id); this.nu.set(plek, null); return [...uit];
  }
}

/** In welke map staat dit? Dropbox noemt een map meestal vóór wat erin zit. Zo niet, dan vragen we ernaar. */
async function ouderVan(k: Koppeling, p: Plekken, plek: string, erbij: (d: DriveDing) => void): Promise<string | null> {
  const er = p.op(boven(plek)); if (er) return er.map ? er.id : null;
  let i: Item; try { i = await vraag<Item>(k, "files/get_metadata", { path: boven(plek) }); } catch (e) { if (/not_found/.test((e as { reden?: string }).reden ?? "")) return null; throw e; }
  if (i[".tag"] !== "folder" || !i.id) return null;
  erbij(ding(i, await ouderVan(k, p, boven(plek), erbij))); p.zet(boven(plek), { id: i.id, map: true, weg: false }); return i.id;
}

async function lijst(k: Koppeling, blad: string | null, o: { in?: string; mappen?: boolean } = {}): Promise<Lijst> {
  const r = await vraag<Blad>(k, `files/list_folder${blad ? "/continue" : ""}`, blad ? { cursor: blad } : o.in ? { ...ALLES, path: o.in === WORTEL ? "" : o.in, recursive: false } : ALLES), er = r.entries.filter((i) => i.id && i[".tag"] !== "deleted");
  const uit = new Map<string, DriveDing>(), p = new Plekken(k);
  if (o.in) for (const i of er) { if (!o.mappen || i[".tag"] === "folder") uit.set(i.id!, ding(i, o.in)); }
  else for (const i of er) { if (!i.path_lower) continue; uit.set(i.id!, ding(i, await ouderVan(k, p, i.path_lower, (d) => uit.set(d.id, d)))); p.zet(i.path_lower, { id: i.id!, map: i[".tag"] === "folder", weg: false }); }
  return { dingen: [...uit.values()], blad: r.has_more ? r.cursor : null };
}
async function veranderd(k: Koppeling, token: string): Promise<{ lijst: Verandering[]; verder: string | null; volgende: string | null }> {
  const r = await vraag<Blad>(k, "files/list_folder/continue", { cursor: token }), p = new Plekken(k), er = new Map<string, Verandering>(), weg = new Set<string>();
  const bekend = db.prepare("SELECT 1 FROM gdrive_ding WHERE koppeling_id = ? AND drive_id = ?");
  // Op volgorde: wat verderop staat is nieuwer.
  for (const i of r.entries) {
    const plek = i.path_lower; if (!plek) continue;
    if (i[".tag"] === "deleted") { for (const id of p.leeg(plek)) { er.delete(id); weg.add(id); } continue; }
    if (!i.id) continue;
    const map = i[".tag"] === "folder", id = i.id, ouder = await ouderVan(k, p, plek, (d) => { er.set(d.id, { fileId: d.id, file: d }); weg.delete(d.id); }), stond = p.op(plek, true); let was: string | undefined;
    if (stond && stond.id !== id) {
      if (stond.map === map && !bekend.get(k.id, id) && bekend.get(k.id, stond.id)) { was = stond.id; er.delete(was); weg.delete(was); }
      else if (p.op(plek)) for (const x of p.leeg(plek)) { er.delete(x); weg.add(x); }
    }
    weg.delete(id); er.set(id, { fileId: id, file: ding(i, ouder), was: was ?? er.get(id)?.was }); p.zet(plek, { id, map, weg: false }, was);
  }
  return { lijst: [...[...weg].map((id) => ({ fileId: id, removed: true })), ...er.values()], verder: r.has_more ? r.cursor : null, volgende: r.has_more ? null : r.cursor };
}

async function inhoud(k: Koppeling, d: { drive_id: string; soort: string }, bereik?: string): Promise<Inhoud> {
  const haal = async (wat: string, arg: object) => { try { return await k.stroom(`${DROPBOX.inhoud}/2/files/${wat}?arg=${encodeURIComponent(JSON.stringify(arg))}`, stukKop(bereik)); } catch (e) { throw netwerk(e, WIE); } };
  const maken = d.soort !== "application/octet-stream", paper = d.soort === soortVoor("markdown");
  let r = await haal(maken ? "export" : "download", { path: d.drive_id, ...(paper ? { export_format: "markdown" } : {}) });
  if (gelukt(r.status, bereik)) return r;
  const tekst = await leesFout(r.inhoud);
  // Is markdown al wat Dropbox uit zichzelf geeft, dan mag je er soms niet apart om vragen.
  if (paper && r.status === 409 && /invalid_export_format/.test(tekst)) { r = await haal("export", { path: d.drive_id }); if (gelukt(r.status, bereik)) return r; weiger(r.status, await leesFout(r.inhoud), r.kop); }
  return weiger(r.status, tekst, r.kop);
}

async function openDaar(k: Koppeling, d: { drive_id: string; is_map: number }) {
  const p = (await vraag<{ path_display?: string }>(k, "files/get_metadata", { path: d.drive_id })).path_display; if (!p) return null;
  const adres = (pad: string) => `https://www.dropbox.com/home${pad.split("/").map(encodeURIComponent).join("/")}`, in_ = p.lastIndexOf("/");
  return d.is_map ? adres(p) : `${adres(p.slice(0, in_))}?${new URLSearchParams({ preview: p.slice(in_ + 1) })}`;
}

registreerLezer("dropbox", {
  naam: WIE, merk: WIE, bij: OPSLAG, soort: "cloud.opslagdienst", scherm: "opslagdienst", functie: DROPBOX_FEATURE, export: false, mappenZelf: true,
  wortel: async () => WORTEL,
  beginToken: async (k) => (await vraag<{ cursor: string }>(k, "files/list_folder/get_latest_cursor", ALLES)).cursor,
  lijst, veranderd, inhoud, openDaar,
});
