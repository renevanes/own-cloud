/** Facturen die zich herhalen, en je vaste producten en diensten. Op de dag zelf staat er een concept klaar; versturen doe je zelf. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { dagHier } from "../dag.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { hier } from "../omgevingen/zaken.js";
import { parseDay } from "../taken/store.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { klantVan } from "../werk/klanten.js";
import { klantKeuzes, maakConcept, regelSchema, regelsKlaar } from "./index.js";
import { BTW_SOORTEN, dagErbij, EENHEDEN, telOp, type Btw, type Eenheid, type Regel } from "./rekenen.js";

export const HERHALEN_FEATURE = "offertes-v1";
registreerVertrek({ id: "facturen-herhalen", naam: "Facturen die zich herhalen", tabellen: ["factuur_herhalen", "producten", "inkoop_door"] });
registreerSoort({ id: "werk.herhalen", onderdeel: "werk", naam: "Een vaste factuur staat klaar", uitleg: "Bij facturen die zich elke maand, elk kwartaal of elk jaar herhalen.", direct: true });

const MAANDEN = { maand: 1, kwartaal: 3, jaar: 12 } as const;
type Elke = keyof typeof MAANDEN;
interface Rij { id: string; user_id: number; klant_id: string; regels: string; kenmerk: string; tekst: string; elke: Elke; dag: number; volgende: string; uren: number; aan: number }
/** Op de 31e begonnen: in een kortere maand de laatste dag, en daarna weer de 31e. */
export function verder(dag: string, elke: Elke, op: number) {
  const [j, m] = dag.split("-").map(Number), eind = new Date(Date.UTC(j, m - 1 + MAANDEN[elke] + 1, 0)); return new Date(Date.UTC(eind.getUTCFullYear(), eind.getUTCMonth(), Math.min(op, eind.getUTCDate()))).toISOString().slice(0, 10);
}
/** {maand}, {kwartaal} en {jaar} in een omschrijving worden die van de dag waarop de factuur klaarstaat, in de taal van je klant. */
export const vul = (tekst: string, dag: string, taal: "nl" | "en") => tekst.replace(/\{(maand|kwartaal|jaar|month|quarter|year)\}/gi, (_, w: string) => {
  const x = w.toLowerCase(); if (x === "jaar" || x === "year") return dag.slice(0, 4); if (x === "kwartaal" || x === "quarter") return String(Math.ceil(Number(dag.slice(5, 7)) / 3));
  return new Date(`${dag}T12:00:00Z`).toLocaleDateString(taal === "en" ? "en-GB" : "nl-NL", { month: "long", timeZone: "UTC" });
});

export function herhaalRonde(nu = Date.now()) {
  if (!runtime.isLeader() || runtime.featuresBlocked() || runtime.featureMissing(HERHALEN_FEATURE) || !onderdeelAan("werk")) return;
  const dag = dagHier(nu);
  for (const r of db.prepare("SELECT * FROM factuur_herhalen WHERE aan = 1 AND volgende <= ? ORDER BY volgende").all(dag) as Rij[]) {
    if (getUser(r.user_id)?.status !== "active" || !onderdeelAan("werk", r.user_id)) continue;
    if (!db.prepare("SELECT 1 FROM klanten WHERE id = ? AND user_id = ?").get(r.klant_id, r.user_id)) { db.prepare("UPDATE factuur_herhalen SET aan = 0 WHERE id = ?").run(r.id); continue; }
    let op = r.volgende, laatste = "", n = 0;
    // Stond de cloud lang uit, dan komen ze er alsnog allemaal, maar niet eindeloos.
    db.transaction(() => {
      const k = klantVan(r.user_id, r.klant_id), taal = klantKeuzes(k).taal;
      for (; op <= dag && n < 12; n++) {
        const na = verder(op, r.elke, r.dag); laatste = maakConcept(r.user_id, r.klant_id, { regels: (JSON.parse(r.regels) as Regel[]).map((x) => ({ ...x, tekst: vul(x.tekst, op, taal) })), kenmerk: r.kenmerk, tekst: vul(r.tekst, op, taal), van: op, tot: dagErbij(na, -1), ...(r.uren ? { uren: dagErbij(op, -1) } : {}) }); op = na;
      }
      db.prepare("UPDATE factuur_herhalen SET volgende = ?, gewijzigd = ? WHERE id = ?").run(op, nu, r.id);
      const t = taalVoor(r.user_id); meld(r.user_id, "werk.herhalen", { titel: vertaalBericht(t, "Er staat een factuur klaar", { los: true }), tekst: k.naam, vertaald: true, link: `werk/factuur/${laatste}`, sleutel: `herhalen:${r.id}:${op}` }, nu);
    })();
  }
}

type Nieuw = { klant: string; regels: Regel[]; elke: Elke; volgende: string; kenmerk?: string; tekst?: string; uren?: boolean };
export function herhaal(me: number, b: Nieuw): string {
  const id = crypto.randomUUID(), nu = Date.now(); klantVan(me, b.klant); parseDay(b.volgende); if (!b.regels.length && !b.uren) throw fail(400, "Er staat nog niets op deze factuur");
  db.prepare("INSERT INTO factuur_herhalen (id,user_id,klant_id,regels,kenmerk,tekst,elke,dag,volgende,uren,aan,gemaakt,gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)").run(id, me, b.klant, JSON.stringify(regelsKlaar(b.regels).map(({ bron: _, ...r }) => r)), b.kenmerk ?? "", b.tekst ?? "", b.elke, Number(b.volgende.slice(8)), b.volgende, b.uren ? 1 : 0, nu, nu); return id;
}

const dagSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, uuid = { type: "string", pattern: "^[0-9a-f-]{36}$" }, ja = { type: "boolean" }, geld = integer(0, 1e9);
type Id = { Params: { id: string } };
type Herhaal = { klant: string; regels: Regel[]; kenmerk: string; tekst: string; elke: Elke; volgende: string; uren: boolean; aan: boolean };
type Product = { naam: string; eenheid: Eenheid; prijs: number; btw: Btw };
export function herhaalRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => { if (!["GET", "HEAD"].includes(req.method) && (runtime.featuresBlocked() || runtime.featureMissing(HERHALEN_FEATURE))) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." }); });
  const mijn = (me: number, id: string): Rij => { const r = db.prepare("SELECT * FROM factuur_herhalen WHERE id = ? AND user_id = ?").get(id, me) as Rij | undefined; if (!r) throw fail(404, "Deze herhaling bestaat niet meer"); return r; };
  const toon = (r: Rij) => { const regels = JSON.parse(r.regels) as Regel[]; return { id: r.id, klant: r.klant_id, regels, kenmerk: r.kenmerk, tekst: r.tekst, elke: r.elke, volgende: r.volgende, uren: !!r.uren, aan: !!r.aan, excl: telOp(regels).excl }; };
  const velden = { regels: list(regelSchema, 500), kenmerk: string(200), tekst: string(4000), elke: { enum: Object.keys(MAANDEN) }, volgende: dagSchema, uren: ja, aan: ja };
  app.get("/api/facturen-herhalen", async (req) => ({ items: (db.prepare(`SELECT * FROM factuur_herhalen WHERE user_id = ?${hier(uid(req), "klant", "klant_id")} ORDER BY aan DESC, volgende`).all(uid(req)) as Rij[]).map(toon) }));
  app.post<{ Body: Nieuw }>("/api/facturen-herhalen", { schema: { body: object({ ...velden, klant: uuid }, ["klant", "regels", "elke", "volgende"]) } }, async (req) => {
    const me = uid(req); return toon(mijn(me, herhaal(me, req.body)));
  });
  app.patch<Id & { Body: Partial<Herhaal> }>("/api/facturen-herhalen/:id", { schema: { body: object(velden) } }, async (req) => {
    const me = uid(req), r = mijn(me, req.params.id), b = req.body; if (b.volgende) parseDay(b.volgende);
    db.prepare("UPDATE factuur_herhalen SET regels=?, kenmerk=?, tekst=?, elke=?, dag=?, volgende=?, uren=?, aan=?, gewijzigd=? WHERE id=?").run(b.regels ? JSON.stringify(regelsKlaar(b.regels).map(({ bron: _, ...x }) => x)) : r.regels, b.kenmerk ?? r.kenmerk, b.tekst ?? r.tekst, b.elke ?? r.elke, b.volgende && b.volgende !== r.volgende ? Number(b.volgende.slice(8)) : r.dag, b.volgende ?? r.volgende, Number(b.uren ?? !!r.uren), Number(b.aan ?? !!r.aan), Date.now(), r.id); return toon(mijn(me, r.id));
  });
  app.delete<Id>("/api/facturen-herhalen/:id", async (req) => { db.prepare("DELETE FROM factuur_herhalen WHERE id = ?").run(mijn(uid(req), req.params.id).id); return { ok: true }; });

  // ───────── Producten en diensten ─────────
  const product = { naam: string(200), eenheid: { enum: Object.keys(EENHEDEN) }, prijs: geld, btw: { enum: BTW_SOORTEN } };
  const lijst = (me: number) => ({ items: db.prepare("SELECT id, naam, eenheid, prijs, btw FROM producten WHERE user_id = ? ORDER BY naam COLLATE NOCASE").all(me) });
  app.get("/api/producten", async (req) => lijst(uid(req)));
  app.put<Id & { Body: Product }>("/api/producten/:id", { schema: { params: object({ id: uuid }), body: object(product, ["naam", "eenheid", "prijs", "btw"]) } }, async (req) => {
    const me = uid(req), b = req.body, naam = b.naam.trim(), van = db.prepare("SELECT user_id FROM producten WHERE id = ?").pluck().get(req.params.id) as number | undefined; if (!naam) throw fail(400, "Geef het een naam"); if (van !== undefined && van !== me) throw fail(404, "Dit product bestaat niet meer");
    db.prepare("INSERT INTO producten (id,user_id,naam,eenheid,prijs,btw,gemaakt) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET naam=excluded.naam, eenheid=excluded.eenheid, prijs=excluded.prijs, btw=excluded.btw").run(req.params.id, me, naam, b.eenheid, b.prijs, b.btw, Date.now()); return lijst(me);
  });
  app.delete<Id>("/api/producten/:id", async (req) => { db.prepare("DELETE FROM producten WHERE id = ? AND user_id = ?").run(req.params.id, uid(req)); return lijst(uid(req)); });

  // ───────── Een bon doorberekenen ─────────
  app.put<Id & { Body: { klant: string; bedrag: number; tekst: string } }>("/api/inkoop/:id/doorberekenen", { schema: { body: object({ klant: uuid, bedrag: geld, tekst: string(500) }, ["klant", "bedrag", "tekst"]) } }, async (req) => {
    const me = uid(req), b = req.body; vrij(me, req.params.id); klantVan(me, b.klant); if (!b.tekst.trim()) throw fail(400, "Vul in wat er op de factuur komt");
    db.prepare("INSERT INTO inkoop_door (inkoop_id,user_id,klant_id,bedrag,tekst) VALUES (?,?,?,?,?) ON CONFLICT(inkoop_id) DO UPDATE SET klant_id=excluded.klant_id, bedrag=excluded.bedrag, tekst=excluded.tekst").run(req.params.id, me, b.klant, b.bedrag, b.tekst.trim()); return { ok: true };
  });
  app.delete<Id>("/api/inkoop/:id/doorberekenen", async (req) => { vrij(uid(req), req.params.id); db.prepare("DELETE FROM inkoop_door WHERE inkoop_id = ? AND user_id = ?").run(req.params.id, uid(req)); return { ok: true }; });
}
/** Staat hij al op een factuur, dan ligt hij vast. */
function vrij(me: number, id: string) {
  if (!db.prepare("SELECT 1 FROM inkoop WHERE id = ? AND user_id = ? AND status = 'goed'").get(id, me)) throw fail(404, "Deze factuur bestaat niet meer");
  if (db.prepare("SELECT 1 FROM factuur_bron WHERE soort = 'bon' AND ding = ?").get(id)) throw fail(409, "Deze staat al op een factuur aan je klant");
}
