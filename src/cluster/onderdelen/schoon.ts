/**
 * Van wat een aanbieder terugstuurt houden we alles, behalve wat geheim is. Twee vangnetten: de naam van het veld, en de inhoud. Staat een sleutel van
 * je cloud ergens in een veld dat gewoon "description" heet, dan gaat hij er dus ook uit. Alleen dat er iets stond blijft te zien.
 */
export const WEG = "(verborgen)";
/** Namen van velden met een geheim, of met het opstartscript waar geheimen in zitten; zonder streepjes, want elke aanbieder schrijft dat anders. */
const GEHEIM = /pass(word|wd|phrase)?$|password|secret|token|credential|privatekey|userdata|customdata|cloudinit|startupscript|adminpass|rootpass|vnc|connectionstring|(access|auth|api|app|consumer|encryption)key$|configdrive|certificatepem/i;
/** Wel zo'n naam, maar openbaar: een nummer, een aantal, of het openbare deel van een sleutel. */
const OPENBAAR = /public|finger|count|enabled|_id$|Id$|-id$|type$/i;
const geheimeNaam = (naam: string) => GEHEIM.test(naam.replace(/[-_ ]/g, "")) && !OPENBAAR.test(naam);
const PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const DIEP = 12, TEKST = 4000;

/** De geheimen die je cloud zelf kent: elke waarde uit de sleutels van aanbieders, opslag en DNS. Korte waarden doen niet mee: die komen toevallig ook elders voor. */
export function geheimenIn(...bronnen: unknown[]): Set<string> {
  const uit = new Set<string>();
  const ga = (x: unknown, naam: string, diep: number) => {
    if (diep > DIEP) return;
    if (typeof x === "string") { if (x.length >= 12 && geheimeNaam(naam)) uit.add(x); return; }
    if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) ga(v, Array.isArray(x) ? naam : k, diep + 1);
  };
  for (const b of bronnen) ga(b, "", 0);
  return uit;
}

export function schoon(x: unknown, geheim: ReadonlySet<string> = new Set(), naam = "", diep = 0): unknown {
  if (x === null || typeof x === "number" || typeof x === "boolean") return x;
  if (geheimeNaam(naam)) return (Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : x) ? WEG : x ?? null;
  if (typeof x === "string") {
    if (PEM.test(x)) return WEG;
    for (const g of geheim) if (x.includes(g)) return WEG;
    return x.length > TEKST ? `${x.slice(0, TEKST)}…` : x;
  }
  if (diep > DIEP || typeof x !== "object") return null;
  if (Array.isArray(x)) return x.map((y) => schoon(y, geheim, naam, diep + 1));
  // Een lijst van { key, value }: dan staat de naam in het veld ernaast.
  const o = x as Record<string, unknown>, eigen = typeof o.key === "string" && "value" in o ? o.key : null;
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, schoon(v, geheim, eigen && k === "value" ? eigen : k === "key" && eigen ? "" : k, diep + 1)]));
}

/** Alles onder elkaar: "public_net.ipv4.ip" met de waarde. Voor de lijst met alle technische gegevens. */
export function plat(x: unknown, voor = ""): [string, string][] {
  if (x === null || x === undefined || x === "") return [];
  if (typeof x !== "object") return [[voor, String(x)]];
  if (Array.isArray(x)) {
    if (!x.length) return [];
    if (x.every((y) => y === null || typeof y !== "object")) return [[voor, x.map(String).join(", ")]];
    return x.flatMap((y, i) => plat(y, `${voor}.${i + 1}`));
  }
  return Object.entries(x).flatMap(([k, v]) => plat(v, voor ? `${voor}.${k}` : k));
}
