/** De boodschappenlijst van het gezin: één lijst, op volgorde van de winkel, die onthoudt wat jullie vaak kopen en waar het ligt. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { db } from "../db.js";
import { fout, gezinSetup, keuzesVan, netjes, thuis, zetKeuzes } from "./basis.js";
import { gangVan, GANGEN, type Gang } from "./gangen.js";

const MAX = 300;
export interface Boodschap { id: string; naam: string; aantal: string; gang: string; af: number | null }
export const sleutel = (naam: string) => naam.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
const EENHEID = "(?:g|gr|gram|kg|kilo|ml|cl|dl|l|liter|el|tl|eetlepels?|theelepels?|stuks?|pak(?:ken)?|pakjes?|blik(?:ken|jes?)?|zak(?:ken|jes?)?|fles(?:sen)?|potten|potjes?|pot|bos(?:sen|jes?)?|teen|tenen|teentjes?|snuf(?:je)?|plak(?:ken|jes?)?|x)";
const DEEL: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
export interface Regel { getal: number | null; eenheid: string; naam: string }
/** "200 g bloem", "2x melk", "1 1/2 kg appels", "½ ui": het getal, de eenheid en de rest. */
export function lees(tekst: string): Regel {
  const s = netjes(tekst, 200).replace(/^[-*•]\s*/, "");
  const m = new RegExp(`^(\\d+(?:[.,]\\d+)?)?\\s*(\\d+\\/\\d+|[½¼¾⅓⅔])?\\s*(?:(${EENHEID})\\b\\.?\\s*)?(.+)$`, "iu").exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return { getal: null, eenheid: "", naam: s };
  const stuk = m[2] ? DEEL[m[2]] ?? m[2].split("/").map(Number).reduce((a, b) => (b ? a / b : 0)) : 0, eenheid = (m[3] ?? "").toLowerCase();
  // "7up" en "3 minuten rijst" blijven gewoon een naam als er geen spatie of eenheid tussen staat.
  if (!m[3] && !/^[\d.,/½¼¾⅓⅔ ]+\s/.test(s)) return { getal: null, eenheid: "", naam: s };
  return { getal: Number((m[1] ?? "0").replace(",", ".")) + stuk, eenheid: eenheid === "x" || /^stuks?$/.test(eenheid) ? "" : eenheid === "gram" || eenheid === "gr" ? "g" : eenheid === "kilo" ? "kg" : eenheid === "liter" ? "l" : eenheid, naam: m[4].trim() };
}
const getalTekst = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
export const aantalTekst = (r: Pick<Regel, "getal" | "eenheid">) => (r.getal === null ? "" : `${getalTekst(r.getal)}${r.eenheid ? ` ${r.eenheid}` : ""}`);

const rijen = (groep: number) => db.prepare("SELECT id,naam,aantal,gang,af FROM boodschappen WHERE user_id=? ORDER BY gemaakt, id").all(groep) as Boodschap[];
/** Zet iets op de lijst. Staat het er al open op, dan telt het aantal erbij op als dat kan. */
export function zetErbij(groep: number, door: number, regels: Regel[], nu = Date.now()): number {
  let n = 0;
  db.transaction(() => {
    for (const r of regels) {
      const k = sleutel(r.naam); if (!k) continue;
      const open = rijen(groep), al = open.find((b) => b.af === null && sleutel(b.naam) === k), oud = al && lees(`${al.aantal} x`);
      if (al) {
        const samen = r.getal === null ? al.aantal : !al.aantal ? aantalTekst(r) : oud?.getal && oud.naam === "x" && oud.eenheid === r.eenheid ? aantalTekst({ getal: oud.getal + r.getal, eenheid: r.eenheid }) : `${al.aantal} + ${aantalTekst(r)}`;
        db.prepare("UPDATE boodschappen SET aantal=? WHERE id=?").run(samen.slice(0, 60), al.id); n++; continue;
      }
      if (open.length >= MAX) throw fout(400, `Er kunnen hooguit ${MAX} boodschappen op de lijst`);
      const eerder = db.prepare("SELECT gang FROM boodschap_eerder WHERE user_id=? AND sleutel=?").pluck().get(groep, k) as string | undefined;
      db.prepare("INSERT INTO boodschappen (id,user_id,naam,aantal,gang,door,gemaakt) VALUES (?,?,?,?,?,?,?)").run(crypto.randomUUID(), groep, r.naam.slice(0, 120), aantalTekst(r).slice(0, 60), eerder ?? gangVan(r.naam), door, nu + n); n++;
    }
  })();
  return n;
}
const onthoud = (groep: number, b: { naam: string; gang: string }, keer: number, nu = Date.now()) => db.prepare(`INSERT INTO boodschap_eerder VALUES (?,?,?,?,?,?)
  ON CONFLICT(user_id,sleutel) DO UPDATE SET naam=excluded.naam, gang=excluded.gang, keer=keer+excluded.keer, laatst=excluded.laatst`).run(groep, sleutel(b.naam), b.naam, b.gang, keer, nu);
export const openstaand = (groep: number) => db.prepare("SELECT COUNT(*) FROM boodschappen WHERE user_id=? AND af IS NULL").pluck().get(groep) as number;

export function gangenVan(groep: number): Gang[] {
  const eigen = (keuzesVan(groep).gangen ?? []).filter((g): g is Gang => GANGEN.includes(g as Gang));
  return [...eigen, ...GANGEN.filter((g) => !eigen.includes(g))];
}

export function boodschapRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const gang = { type: "string", enum: GANGEN };
  const lijst = (groep: number) => {
    const gangen = gangenVan(groep), items = rijen(groep), op = new Set(items.filter((b) => b.af === null).map((b) => sleutel(b.naam)));
    const plek = (b: Boodschap) => gangen.indexOf(b.gang as Gang);
    const vaak = (db.prepare("SELECT naam,sleutel FROM boodschap_eerder WHERE user_id=? AND keer>0 ORDER BY keer DESC, laatst DESC LIMIT 40").all(groep) as { naam: string; sleutel: string }[]).filter((v) => !op.has(v.sleutel)).slice(0, 12).map((v) => v.naam);
    return { gangen, vaak, items: items.sort((a, b) => Number(a.af !== null) - Number(b.af !== null) || plek(a) - plek(b)) };
  };
  const mijn = (groep: number, id: string) => {
    const b = db.prepare("SELECT id,naam,aantal,gang,af FROM boodschappen WHERE id=? AND user_id=?").get(id, groep) as Boodschap | undefined;
    if (!b) throw fout(404, "Dit staat niet meer op de lijst");
    return b;
  };
  app.get("/api/gezin/boodschappen", async (req) => lijst(thuis(req).id));
  /** Meer dingen tegelijk kan met komma's of regels. */
  app.post<{ Body: { tekst: string } }>("/api/gezin/boodschappen", { schema: { body: object({ tekst: string(4000) }, ["tekst"]) } }, async (req) => {
    const t = thuis(req), regels = req.body.tekst.split(/\n|,(?!\d)/).map(lees).filter((r) => sleutel(r.naam));
    if (!regels.length) throw fout(400, "Schrijf op wat je nodig hebt");
    zetErbij(t.id, t.ik, regels); return lijst(t.id);
  });
  app.patch<{ Params: { id: string }; Body: { naam?: string; aantal?: string; gang?: Gang; af?: boolean } }>("/api/gezin/boodschappen/:id", { schema: { body: object({ naam: string(120), aantal: string(60), gang, af: { type: "boolean" } }) } }, async (req) => {
    const t = thuis(req), b = mijn(t.id, req.params.id), w = req.body, naam = w.naam === undefined ? b.naam : netjes(w.naam, 120);
    if (!sleutel(naam)) throw fout(400, "Vul een naam in");
    const nieuw = { naam, aantal: w.aantal === undefined ? b.aantal : netjes(w.aantal, 60), gang: w.gang ?? b.gang, af: w.af === undefined ? b.af : w.af ? b.af ?? Date.now() : null };
    db.transaction(() => {
      db.prepare("UPDATE boodschappen SET naam=?,aantal=?,gang=?,af=? WHERE id=?").run(nieuw.naam, nieuw.aantal, nieuw.gang, nieuw.af, b.id);
      if (w.gang) onthoud(t.id, nieuw, 0); // voortaan ligt het daar
    })();
    return lijst(t.id);
  });
  app.delete<{ Params: { id: string } }>("/api/gezin/boodschappen/:id", async (req) => { const t = thuis(req); db.prepare("DELETE FROM boodschappen WHERE id=?").run(mijn(t.id, req.params.id).id); return lijst(t.id); });
  /** Boodschappen gedaan: wat is afgevinkt gaat van de lijst en telt mee voor "vaak". */
  app.post("/api/gezin/boodschappen/klaar", async (req) => {
    const t = thuis(req);
    db.transaction(() => {
      for (const b of rijen(t.id)) if (b.af !== null) onthoud(t.id, b, 1);
      db.prepare("DELETE FROM boodschappen WHERE user_id=? AND af IS NOT NULL").run(t.id);
    })();
    return lijst(t.id);
  });
  app.put<{ Body: { gangen: Gang[] } }>("/api/gezin/gangen", { schema: { body: object({ gangen: { type: "array", maxItems: GANGEN.length, uniqueItems: true, items: gang } }, ["gangen"]) } }, async (req) => { const t = thuis(req); zetKeuzes(t.id, { gangen: req.body.gangen }); return lijst(t.id); });
}
