/**
 * Gesprekken uitschrijven: van een opname naar tekst, op de eigen server. De opname zelf staat bij Bestanden; het toestel zet hem om
 * naar kaal geluid (16.000 metingen per seconde, mono) en stuurt dat in stukken. De server bewaart dat alleen tot de tekst klaar is.
 * Eén opname tegelijk, op de achtergrond. De eigenaar kiest het spraakmodel, want dat kost ruimte en rekentijd op de server.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { object, integer, string } from "../../apiContract.js";
import { geheugen } from "../../assistent/modellen.js";
import { uid } from "../../auth.js";
import { access } from "../../bestanden/delen.js";
import { runtime } from "../../cluster/runtime.js";
import { config } from "../../config.js";
import { db } from "../../db.js";
import { registreerOnderdeel } from "../../gebruik/index.js";
import { meld, registreerSoort } from "../../meldingen/index.js";
import { vertaalBericht } from "../../taal/berichten.js";
import { taalVoor } from "../../taal/gebruiker.js";
import { getUser } from "../../users.js";
import { pauze } from "../../druk.js";
import { bak, beschermd, blocked, instellingen, mis, nietGevonden, UUR, type Ding } from "../bak.js";
import { kanHier, schrijfUit, stopLuisteren, wavKop, type Zin } from "./luisteraar.js";
import { aanrader, gekozen, haalModel, kies, klaar, MODELLEN, modelPad, past, ruimteVrij, stand, stopOphalen } from "./model.js";

const DEEL = "uitschrijven", HZ = 16_000, STUK = 8 * 1024 ** 2, MAX_DUUR = 4 * UUR, MAX_WACHT = 20, TALEN = ["nl", "en", "de", "fr", "auto"] as const;
registreerOnderdeel({ id: DEEL, naam: "Gesprekken uitschrijven", uitleg: "Maakt van een opname tekst, op je eigen server.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "microfoon", scherm: true, nodig: "bestanden",
  kan: ["Opnemen in de app, of een opname kiezen", "Meelezen terwijl je terugluistert", "Zoeken in wat er gezegd is"],
  gegevens: "Het uitschrijven gebeurt op je eigen server.",
});
registreerSoort({ id: "uitschrijven.klaar", onderdeel: "persoonlijk", deel: DEEL, naam: "Een gesprek is uitgeschreven", uitleg: "De tekst van je opname staat klaar.", direct: true });

interface Gesprek { naam: string; bestand: number; duur: number; taal: string; stand: "sturen" | "wacht" | "klaar" | "mis"; fout: string; begin: string }
const gesprekken = bak<Gesprek>(DEEL, "gesprek"), keuze = instellingen<{ taal: string }>(DEEL, { taal: "nl" });
const map = () => path.join(config.dataDir, "tmp", "uitschrijven");
const ruw = (id: string) => path.join(map(), `${id}.pcm`), wav = (id: string) => path.join(map(), `${id}.wav`);
const wisGeluid = (id: string) => { for (const f of [ruw(id), wav(id)]) fs.rmSync(f, { force: true }); };
const maat = (f: string) => { try { return fs.statSync(f).size; } catch { return -1; } };

let bezig: { id: string; deel: number; weg: boolean } | null = null, aanHetWerk = false;
const bruikbaar = () => { const m = gekozen(); return !!m && klaar(m) && kanHier(); };
const magSchrijven = () => runtime.isLeader() && !blocked();

/** Hoeveel opnames wachten, voor het scherm Op de achtergrond. */
export const opnamesInRij = () => gesprekken.alles().filter((g) => g.kort.stand === "wacht").length;
/** Werkt de rij af. Na een andere leider staat het geluid er niet meer; dan kan de gebruiker het opnieuw sturen. */
export async function uitschrijfRonde() {
  if (aanHetWerk || !magSchrijven()) return;
  aanHetWerk = true;
  try {
    if (kanHier()) await haalModel();
    for (;;) {
      if (!magSchrijven() || !bruikbaar() || pauze("uitschrijven")) return;
      const m = gekozen()!, wachtend = gesprekken.alles().filter((g) => g.kort.stand === "wacht").sort((a, b) => a.bijgewerkt - b.bijgewerkt);
      const g = wachtend[0]; if (!g) return;
      if (getUser(g.user)?.status !== "active") { gesprekken.zet(g.user, g.id, { ...g.kort, stand: "mis" }); wisGeluid(g.id); continue; }
      if (maat(wav(g.id)) < 0) { gesprekken.zet(g.user, g.id, { ...g.kort, stand: "mis", fout: "De server is intussen gewisseld. Probeer het opnieuw." }); continue; }
      if (geheugen().vrij < m.geheugen) return; // straks weer
      await doe(g, modelPad(m));
    }
  } finally { aanHetWerk = false; }
}
async function doe(g: Ding<Gesprek>, model: string) {
  const nu = (bezig = { id: g.id, deel: 0, weg: false });
  let zinnen: Zin[] | null = null, fout = "";
  try { zinnen = await schrijfUit({ wav: wav(g.id), model, taal: g.kort.taal, duur: g.kort.duur, voortgang: (d) => { nu.deel = d; } }); }
  catch (e) { fout = (e as Error).message; console.error("uitschrijven:", fout); }
  bezig = null;
  // Tijdens het luisteren kan het gesprek weggehaald zijn, of een andere server de leiding hebben.
  if (nu.weg || !magSchrijven()) return;
  const vers = gesprekken.haal(g.user, g.id)?.kort; if (!vers) return wisGeluid(g.id);
  if (!zinnen) gesprekken.zet(g.user, g.id, { ...vers, stand: "mis", fout: "Het uitschrijven lukte niet. Probeer het opnieuw." });
  else {
    gesprekken.zet(g.user, g.id, { ...vers, stand: "klaar", fout: "", begin: zinnen.map((z) => z[1]).join(" ").slice(0, 120) }, { data: JSON.stringify(zinnen) });
    meld(g.user, "uitschrijven.klaar", { titel: "Je gesprek is uitgeschreven", tekst: vers.naam, link: `deel/${DEEL}/${g.id}`, sleutel: `uitschrijven:${g.id}` });
  }
  wisGeluid(g.id);
}
/** Geluid waar geen wachtend gesprek meer bij hoort, en half gestuurd geluid van gisteren. */
export function ruimGeluid(nu = Date.now()) {
  let namen: string[]; try { namen = fs.readdirSync(map()); } catch { return; }
  const nodig = new Set(gesprekken.alles().filter((g) => g.kort.stand === "wacht" || (g.kort.stand === "sturen" && nu - g.bijgewerkt < 24 * UUR)).map((g) => g.id));
  for (const n of namen) if (!nodig.has(n.split(".")[0])) fs.rmSync(path.join(map(), n), { force: true });
}
const start = () => void uitschrijfRonde().catch((e) => console.error("uitschrijven:", (e as Error).message));

export function uitschrijfRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const zeg = (ik: number, s: string) => s && vertaalBericht(taalVoor(ik), s);
  const toon = (g: Ding<Gesprek>) => ({ id: g.id, op: g.moment, ...g.kort, fout: zeg(g.user, g.kort.fout), ...(bezig?.id === g.id ? { deel: bezig.deel } : {}) });
  const mijn = (ik: number, id: string) => { const g = gesprekken.haal(ik, id); if (!g) throw nietGevonden(); return g; };

  app.get<{ Querystring: { q?: string } }>("/api/uitschrijven", { schema: { querystring: object({ q: string(100) }) } }, async (req) => {
    const ik = uid(req), q = req.query.q?.trim(), m = gekozen(), s = stand();
    const raak = q ? new Set(db.prepare("SELECT id FROM persoonlijk WHERE user_id = ? AND deel = ? AND soort = 'gesprek' AND (instr(plat(data), plat(?)) OR instr(plat(json_extract(kort, '$.naam')), plat(?)))").pluck().all(ik, DEEL, q, q) as string[]) : null;
    return {
      ...(s.stand === "fout" ? { ...s, fout: zeg(ik, s.fout) } : s), eigenaar: !!getUser(ik)?.owner, kan: kanHier(), taal: keuze.lees(ik).taal, model: m?.id ?? null, aanrader: aanrader()?.id ?? null,
      modellen: MODELLEN.map((x) => ({ id: x.id, grootte: x.grootte, past: past(x) })),
      items: gesprekken.lijst(ik).filter((g) => !raak || raak.has(g.id)).map(toon),
    };
  });
  // Alleen de eigenaar: het kost ruimte en rekentijd op de server.
  app.put<{ Body: { model: string | null } }>("/api/uitschrijven/model", { schema: { body: object({ model: { type: ["string", "null"], maxLength: 20 } }, ["model"]) } }, async (req) => {
    if (!getUser(uid(req))?.owner) throw mis("Dit kan alleen de eigenaar van deze cloud", 403);
    kies(req.body.model); if (!req.body.model) stopLuisteren(); start();
    return { ok: true };
  });
  app.put<{ Body: { taal: string } }>("/api/uitschrijven/taal", { schema: { body: object({ taal: { enum: TALEN } }, ["taal"]) } }, async (req) => keuze.zet(uid(req), { taal: req.body.taal }));

  /** Een nieuw gesprek bij een opname in Bestanden. Daarna stuurt het toestel het geluid. */
  app.post<{ Body: { bestand: number } }>("/api/uitschrijven", { schema: { body: object({ bestand: integer(1) }, ["bestand"]) } }, async (req) => {
    const ik = uid(req), a = access(req.body.bestand, ik);
    if (!a || a.file.deleted_at || a.file.is_folder) throw mis("Deze opname bestaat niet meer", 404);
    if (gesprekken.aantal(ik) >= 1000) throw mis("Je hebt te veel gesprekken. Verwijder eerst wat oude.");
    const naam = a.file.name.replace(/\.[^.]{1,5}$/, "");
    return toon(gesprekken.haal(ik, gesprekken.maak(ik, { naam, bestand: a.file.id, duur: 0, taal: keuze.lees(ik).taal, stand: "sturen", fout: "", begin: "" }))!);
  });
  /** Het geluid, in stukken van hooguit 8 MB en op volgorde. Met `klaar` erbij gaat het in de rij. */
  app.post<{ Params: { id: string }; Querystring: { vanaf: number; klaar?: number } }>("/api/uitschrijven/:id/geluid", { bodyLimit: STUK, schema: { querystring: object({ vanaf: integer(0), klaar: integer(0, 1) }, ["vanaf"]) } }, async (req) => {
    const ik = uid(req), g = mijn(ik, req.params.id), stuk = req.body as Buffer, { vanaf } = req.query;
    if (!bruikbaar()) throw mis("Het spraakmodel staat nog niet klaar", 409);
    if (!Buffer.isBuffer(stuk) || !stuk.length || stuk.length % 2) throw mis("Dit is geen geluid");
    if (g.kort.stand === "wacht") throw mis("Dit gesprek staat al in de rij", 409);
    if (vanaf + stuk.length > (MAX_DUUR / 1000) * HZ * 2) throw mis("Deze opname duurt langer dan vier uur. Knip hem eerst in stukken.");
    if (gesprekken.lijst(ik).filter((x) => x.kort.stand === "wacht").length >= MAX_WACHT) throw mis("Er staan al veel gesprekken in de rij. Probeer het straks opnieuw.", 429);
    fs.mkdirSync(map(), { recursive: true });
    if (!ruimteVrij(map(), stuk.length)) throw mis("Er is te weinig ruimte op de server", 507);
    const f = ruw(g.id);
    if (vanaf === 0) fs.writeFileSync(f, wavKop(0), { mode: 0o600 }); else if (maat(f) !== vanaf + 44) throw mis("Het sturen liep vast. Probeer het opnieuw.", 409);
    fs.appendFileSync(f, stuk);
    if (!req.query.klaar) { gesprekken.zet(ik, g.id, { ...g.kort, stand: "sturen", fout: "" }); return { ok: true }; }
    const bytes = vanaf + stuk.length, fd = fs.openSync(f, "r+"); fs.writeSync(fd, wavKop(bytes), 0, 44, 0); fs.closeSync(fd); fs.renameSync(f, wav(g.id));
    gesprekken.zet(ik, g.id, { ...g.kort, stand: "wacht", fout: "", taal: keuze.lees(ik).taal, duur: Math.round((bytes / 2 / HZ) * 1000) });
    start();
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/uitschrijven/:id", async (req) => {
    const ik = uid(req), g = mijn(ik, req.params.id), a = access(g.kort.bestand, ik), f = a && !a.file.deleted_at ? a.file : null;
    return { ...toon(g), opname: f && `/api/bestanden/${f.id}/inhoud/${encodeURIComponent(f.name)}`, zinnen: JSON.parse(gesprekken.data(ik, g.id) || "[]") as Zin[] };
  });
  app.patch<{ Params: { id: string }; Body: { naam: string } }>("/api/uitschrijven/:id", { schema: { body: object({ naam: { ...string(200), minLength: 1 } }, ["naam"]) } }, async (req) => {
    const ik = uid(req), g = mijn(ik, req.params.id); gesprekken.zet(ik, g.id, { ...g.kort, naam: req.body.naam.trim() || g.kort.naam }); return { ok: true };
  });
  /** Alleen de tekst; de opname blijft bij Bestanden staan. */
  app.delete<{ Params: { id: string } }>("/api/uitschrijven/:id", async (req) => {
    const g = mijn(uid(req), req.params.id); gesprekken.wis(g.user, g.id);
    if (bezig?.id === g.id) { bezig.weg = true; stopLuisteren(); }
    wisGeluid(g.id); return { ok: true };
  });
  app.addHook("onClose", async () => { stopOphalen(); if (bezig) bezig.weg = true; stopLuisteren(); });
}
