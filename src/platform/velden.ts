// taal: niet vertalen (de beschrijving voor bouwers is in het Engels)
/**
 * Hoe een veld buiten heet en eruitziet (Engels, tijden als 2026-01-31T09:00:00Z) en hoe het binnen heet (tijden in milliseconden). Uit
 * dezelfde beschrijving komen de controle van wat er binnenkomt, de omzetting en de uitleg voor bouwers.
 */
type Basis = "text" | "integer" | "boolean" | "time" | "date";
export interface Veld {
  /** Naam binnen de cloud. */
  in: string; type: Basis | "object" | "list"; uitleg: string;
  leeg?: boolean; max?: number; min?: number; patroon?: string;
  /** Buiten → binnen, bijvoorbeeld { daily: "dag" }. */
  keuze?: Record<string, string>;
  /** Bij object en list. Een list zonder velden is een lijst met tekst. */
  velden?: Velden;
}
export type Velden = Record<string, Veld>;
type Obj = Record<string, unknown>;

const enkel = (v: Veld): Obj => {
  if (v.keuze) return { type: "string", enum: Object.keys(v.keuze) };
  switch (v.type) {
    case "text": return { type: "string", ...(v.max ? { maxLength: v.max } : {}), ...(v.min ? { minLength: v.min } : {}), ...(v.patroon ? { pattern: v.patroon } : {}) };
    case "integer": return { type: "integer", ...(v.min !== undefined ? { minimum: v.min } : {}), ...(v.max !== undefined ? { maximum: v.max } : {}) };
    case "boolean": return { type: "boolean" };
    case "time": return { type: "string", format: "date-time" };
    case "date": return { type: "string", format: "date" };
    case "object": return schema(v.velden!);
    case "list": return { type: "array", items: v.velden ? schema(v.velden) : { type: "string", maxLength: 1000 }, ...(v.max ? { maxItems: v.max } : {}) };
  }
};
/** Het JSON-schema, voor de controle en voor de uitleg. */
export function schema(velden: Velden, verplicht: string[] = [], uitleg = false): Obj {
  return { type: "object", additionalProperties: false, ...(verplicht.length ? { required: verplicht } : {}), properties: Object.fromEntries(Object.entries(velden).map(([naam, v]) => {
    const s = v.type === "object" && uitleg ? schema(v.velden!, [], true) : enkel(v);
    if (v.leeg) { s.type = [s.type as string, "null"]; if (s.enum) s.enum = [...(s.enum as string[]), null]; }
    return [naam, uitleg ? { ...s, description: v.uitleg } : s];
  })) };
}

export function naarBinnen(velden: Velden, wat: Obj): Obj {
  const uit: Obj = {};
  for (const [naam, v] of Object.entries(velden)) {
    const w = wat[naam];
    if (w === undefined) continue;
    uit[v.in] = w === null ? null : v.keuze ? v.keuze[w as string] : v.type === "time" ? Date.parse(w as string)
      : v.type === "object" ? naarBinnen(v.velden!, w as Obj) : v.type === "list" && v.velden ? (w as Obj[]).map((x) => naarBinnen(v.velden!, x)) : w;
  }
  return uit;
}

/** Alleen wat beschreven staat gaat naar buiten; een nieuw veld binnen komt er dus nooit per ongeluk bij. */
export function naarBuiten(velden: Velden, wat: Obj): Obj {
  return Object.fromEntries(Object.entries(velden).map(([naam, v]) => {
    const w = wat[v.in];
    if (w === null || w === undefined) return [naam, v.type === "list" ? [] : v.type === "boolean" ? false : v.leeg ? null : v.type === "text" ? "" : null];
    if (v.keuze) return [naam, Object.entries(v.keuze).find(([, b]) => b === w)?.[0] ?? null];
    if (v.type === "time") return [naam, new Date(w as number).toISOString()];
    if (v.type === "boolean") return [naam, !!w];
    if (v.type === "text" || v.type === "date") return [naam, String(w)];
    if (v.type === "object") return [naam, naarBuiten(v.velden!, w as Obj)];
    if (v.type === "list") return [naam, v.velden ? (w as Obj[]).map((x) => naarBuiten(v.velden!, x)) : w];
    return [naam, w];
  }));
}
