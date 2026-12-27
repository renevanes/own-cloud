/** Mijn auto, Mijn routes en Klembord delen: het scherm doet het werk, de cloud bewaart het (en neemt het mee in de back-up). */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { runtime } from "../cluster/runtime.js";
import { bak, beschermd, blocked, gebruikersMet, idUit, lijstRoutes, mis, nietGevonden, UUR } from "./bak.js";

const eigen = { voor: [], label: "prive", pakket: "persoonlijk", scherm: true } as const;
registreerOnderdeel({ id: "mijn-auto", naam: "Mijn auto", uitleg: "Onthoudt waar je auto staat en waarschuwt voordat je parkeertijd om is.", icoon: "plek", ...eigen,
  kan: ["Eén tik als je geparkeerd hebt", "De weg terug op de kaart", "Een seintje voordat je parkeertijd om is"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerOnderdeel({ id: "mijn-routes", naam: "Mijn routes", uitleg: "Je wandelingen en fietstochten, met afstand en snelheid. Neem ze op of haal ze uit een GPX-bestand.", icoon: "kaart", ...eigen,
  kan: ["Een route opnemen met je telefoon", "Routes uit andere apps toevoegen als GPX-bestand", "Afstand, tijd en snelheid terugzien"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerOnderdeel({ id: "klembord", naam: "Klembord delen", uitleg: "Zet een tekst of link klaar op het ene toestel en plak hem op het andere.", icoon: "plak", ...eigen,
  kan: ["Een tekst of link op al je toestellen", "Zelf kiezen hoe lang het blijft staan"],
  gegevens: "Alles blijft in je eigen cloud.",
});
registreerSoort({ id: "auto.parkeren", onderdeel: "persoonlijk", deel: "mijn-auto", naam: "Je parkeertijd is bijna om", uitleg: "Een kwartier van tevoren.", standaard: { belang: "dringend", altijd: true }, direct: true });

const tijdstip = integer(0, 7_258_118_400_000);
const plaats = { lat: { type: "number", minimum: -90, maximum: 90 }, lon: { type: "number", minimum: -180, maximum: 180 } };

// ───────── Mijn auto ─────────

interface Plek { lat?: number; lon?: number; straal?: number; notitie: string; sinds: number; tot: number; weg: number }
const plekken = bak<Plek>("mijn-auto", "plek");
export function parkeerRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  const wie = gebruikersMet("mijn-auto");
  if (wie.size) for (const d of plekken.alles()) {
    if (wie.has(d.user) && !d.kort.weg && d.kort.tot > nu && d.kort.tot - nu <= 15 * 60_000) meld(d.user, "auto.parkeren", { titel: "Je parkeertijd is bijna om", tekst: d.kort.notitie, link: "deel/mijn-auto", sleutel: `parkeren:${d.id}:${d.kort.tot}`, vertaald: false }, nu);
  }
}

// ───────── Klembord ─────────

interface Tekst { tekst: string; toestel: string; tot: number }
const klembord = bak<Tekst>("klembord", "tekst");
export const ruimKlembord = (nu = Date.now()) => { if (runtime.isLeader() && !blocked()) for (const d of klembord.alles()) if (d.kort.tot <= nu) klembord.wis(d.user, d.id); };

interface Route { naam: string; soort: string; begin: number; duur: number; beweegt: number; meter: number; top: number; stijgt: number; daalt: number; lijn: string }

export function autoRoutes(app: FastifyInstance) {
  beschermd(app, "mijn-auto");
  lijstRoutes<Partial<Plek>, Plek>(app, { deel: "mijn-auto", pad: "plekken", soort: "plek", max: 300, vol: "Er staan al 300 parkeerplekken in de lijst. Haal er eerst een paar weg.",
    velden: { ...plaats, straal: { type: "number", minimum: 0, maximum: 100_000 }, notitie: string(500), sinds: tijdstip, tot: tijdstip, weg: tijdstip },
    kort: (b) => ({ ...(b.lat === undefined || b.lon === undefined ? {} : { lat: b.lat, lon: b.lon, straal: Math.round(b.straal ?? 0) }), notitie: b.notitie?.trim() ?? "", sinds: b.sinds ?? Date.now(), tot: b.tot ?? 0, weg: b.weg ?? 0 }), moment: (k) => k.sinds });
}
export function routeRoutes(app: FastifyInstance) {
  beschermd(app, "mijn-routes");
  const getal = { type: "number", minimum: 0, maximum: 1e9 };
  lijstRoutes<Route & { punten: unknown[] }, Route>(app, { deel: "mijn-routes", pad: "routes", soort: "route", max: 2000, bodyLimit: 12 * 1024 ** 2, vol: "Er staan al 2000 routes in de lijst. Haal er eerst een paar weg.",
    velden: { naam: string(120), soort: { enum: ["wandelen", "hardlopen", "fietsen", "auto", "anders"] }, begin: tijdstip, duur: getal, beweegt: getal, meter: getal, top: getal, stijgt: getal, daalt: getal, lijn: string(6000),
      punten: list({ type: "array", items: { type: ["number", "null"] }, minItems: 4, maxItems: 4 }, 100_000) },
    verplicht: ["naam", "begin", "meter", "punten"],
    kort: (b) => ({ naam: b.naam.trim() || "Route", soort: b.soort ?? "wandelen", begin: b.begin, duur: b.duur ?? 0, beweegt: b.beweegt ?? 0, meter: b.meter, top: b.top ?? 0, stijgt: b.stijgt ?? 0, daalt: b.daalt ?? 0, lijn: b.lijn ?? "" }), moment: (k) => k.begin, data: (b) => JSON.stringify(b.punten) });
  const routes = bak<Route>("mijn-routes", "route");
  app.get("/api/mijn-routes/routes/:id/punten", async (req) => { const d = routes.data(uid(req), idUit(req)); if (d === undefined) throw nietGevonden(); return { punten: JSON.parse(d || "[]") }; });
  /** Alleen de naam of de soort: dan hoeven de punten niet opnieuw mee. */
  app.patch<{ Params: { id: string }; Body: { naam?: string; soort?: string } }>("/api/mijn-routes/routes/:id", { schema: { body: object({ naam: { ...string(120), minLength: 1 }, soort: { enum: ["wandelen", "hardlopen", "fietsen", "auto", "anders"] } }) } }, async (req) => {
    const ik = uid(req), d = routes.haal(ik, req.params.id); if (!d) throw nietGevonden();
    routes.zet(ik, d.id, { ...d.kort, ...req.body }); return { ok: true };
  });
}
export function klembordRoutes(app: FastifyInstance) {
  beschermd(app, "klembord");
  app.get("/api/klembord", async (req) => ({ items: klembord.lijst(uid(req)).filter((d) => d.kort.tot > Date.now()).map((d) => ({ id: d.id, gemaakt: d.gemaakt, ...d.kort })) }));
  app.post<{ Body: { tekst: string; toestel?: string; uren?: number } }>("/api/klembord", { bodyLimit: 300_000, schema: { body: object({ tekst: { ...string(200_000), minLength: 1 }, toestel: string(40), uren: { enum: [1, 24, 168] } }, ["tekst"]) } }, async (req) => {
    const ik = uid(req), { tekst, toestel = "", uren = 24 } = req.body;
    if (!tekst.trim()) throw mis("Er staat niets op je klembord");
    for (const oud of klembord.lijst(ik).slice(19)) klembord.wis(ik, oud.id); // de laatste twintig
    return { id: klembord.maak(ik, { tekst, toestel, tot: Date.now() + uren * UUR }) };
  });
  app.delete<{ Params: { id: string } }>("/api/klembord/:id", async (req) => { if (!klembord.wis(uid(req), req.params.id)) throw nietGevonden(); return { ok: true }; });
}
