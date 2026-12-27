/** Wat er meekomt uit Google Drive, OneDrive of andere opslag: welke mappen, welke soorten bestanden, vanaf wanneer en hoe groot hooguit. */
export const MAP = "application/vnd.google-apps.folder", GOOGLE = "application/vnd.google-apps.";
/** Iets zonder inhoud die op te halen is, zoals een notitieblok van OneNote. */
export const PAKKET = `${GOOGLE}pakket`;
/** Documenten van Google zelf hebben geen bestand; Google maakt er een van, zoals ook bij Takeout. */
const ALS: Record<string, [mime: string, ext: string]> = {
  document: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
  spreadsheet: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
  presentation: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx"],
  drawing: ["image/png", ".png"], jam: ["application/pdf", ".pdf"], paper: ["text/markdown", ".md"],
};
/** Dropbox kent ook documenten zonder eigen bestand, van Google of van Paper. Het noemt waar het ze in om kan zetten. */
const UIT_DROPBOX: Record<string, string> = { docx: "document", xlsx: "spreadsheet", pptx: "presentation", markdown: "paper" };
export const soortVoor = (vorm: string) => (UIT_DROPBOX[vorm] ? GOOGLE + UIT_DROPBOX[vorm] : undefined);
export const alsBestand = (soort: string) => (soort.startsWith(GOOGLE) ? ALS[soort.slice(GOOGLE.length)] ?? null : undefined);

export const GROEPEN = ["documenten", "fotos", "videos", "geluid", "overig"] as const;
export type Groep = (typeof GROEPEN)[number];
const DOCUMENT = /^text\/|pdf|msword|ms-excel|ms-powerpoint|officedocument|opendocument|epub|rtf|google-apps\.(document|spreadsheet|presentation|jam|paper)/;
/** Google weet niet van elk bestand wat het is. Dan kijken we naar het achtervoegsel. */
const EXT: [Groep, RegExp][] = [
  ["documenten", /\.(pdf|docx?|xlsx?|pptx?|od[tsp]|txt|md|csv|rtf|epub|pages|numbers|key)$/i], ["fotos", /\.(jpe?g|png|gif|webp|heic|heif|tiff?|bmp|svg|dng|cr2|nef|arw|raw)$/i],
  ["videos", /\.(mp4|mov|avi|mkv|webm|m4v|mts|3gp)$/i], ["geluid", /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/i],
];
export function groepVan(soort: string, naam: string): Groep {
  if (soort.startsWith("image/") || soort === `${GOOGLE}drawing`) return "fotos";
  if (soort.startsWith("video/")) return "videos";
  if (soort.startsWith("audio/")) return "geluid";
  return DOCUMENT.test(soort) ? "documenten" : EXT.find(([, r]) => r.test(naam))?.[0] ?? "overig";
}

/** Een map met een eigen keuze. `ouders` = de mappen erboven, zodat het scherm kan opruimen als je een map erboven kiest. */
export interface MapKeuze { id: string; naam: string; aan: boolean; ouders: string[] }
export interface Keuze {
  /** Geldt voor alles wat niet onder een map met een eigen keuze valt. */
  alles: boolean; mappen: MapKeuze[]; soorten: Groep[];
  /** Alleen wat sinds deze dag veranderde ("2024-01-01"), of null. */
  vanaf: string | null;
  /** Hooguit zo groot (bytes); 0 = geen grens. */
  max: number;
}
export const STANDAARD: Keuze = { alles: true, mappen: [], soorten: [...GROEPEN], vanaf: null, max: 0 };
export const leesKeuze = (tekst: string): Keuze => { try { return { ...STANDAARD, ...(JSON.parse(tekst) as Partial<Keuze>) }; } catch { return STANDAARD; } };

/** Groter dan dit past niet in Bestanden (src/work.ts, spoolUpload). */
export const TE_GROOT = 8 * 1024 ** 3;
export interface Ding { drive_id: string; ouder: string | null; naam: string; soort: string; is_map: number; grootte: number; gewijzigd: number; dicht: number; weg: number; gezet: string | null }
/** Waarom iets niet meekomt: buiten Mijn Drive, map of filter niet gekozen, geen bestand, te groot, downloaden mag niet, of in Google weggegooid. */
export type Reden = "" | "buiten" | "map" | "filter" | "soort" | "groot" | "dicht" | "weg";

/** Geeft per ding of het meekomt. De map die het dichtst bij het bestand staat, bepaalt het. */
export function kiezer(k: Keuze, wortel: string, zoek: (id: string) => Ding | undefined): (d: Ding) => Reden {
  const eigen = new Map(k.mappen.map((m) => [m.id, m.aan])), sinds = k.vanaf ? Date.parse(k.vanaf) : 0, soorten = new Set(k.soorten), bekend = new Map<string, Reden>();
  const inMap = (id: string | null, diep = 0): Reden => {
    if (id === wortel) return k.alles ? "" : "map";
    if (!id || diep > 200) return "buiten";
    const er = bekend.get(id); if (er !== undefined) return er;
    const m = zoek(id), boven = m ? inMap(m.ouder, diep + 1) : "buiten", zelf = eigen.get(id);
    const uit: Reden = !m || boven === "buiten" ? "buiten" : m.weg || boven === "weg" ? "weg" : zelf === undefined ? boven : zelf ? "" : "map";
    bekend.set(id, uit); return uit;
  };
  return (d) => {
    const map = d.is_map ? inMap(d.drive_id) : inMap(d.ouder);
    if (d.weg && map !== "buiten") return "weg";
    if (map || d.is_map) return map;
    if (alsBestand(d.soort) === null) return "soort";
    if (d.dicht) return "dicht";
    if (d.grootte > TE_GROOT) return "groot";
    // Wat al binnen is houden we bij, ook als het intussen buiten het filter valt. Anders blijft er stil een oude versie staan.
    return !d.gezet && (d.gewijzigd < sinds || (k.max > 0 && d.grootte > k.max) || !soorten.has(groepVan(d.soort, d.naam))) ? "filter" : "";
  };
}
