/** Recepten en het weekmenu: wat eten we deze week, en de ingrediënten in één tik op de boodschappenlijst. */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { db } from "../db.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { platteTekst } from "../platteTekst.js";
import { haalOp } from "../veiligophalen.js";
import { DAG_PATROON, dagVan, fout, gezinSetup, id, keuzesVan, netjes, plus, thuis, zetKeuzes } from "./basis.js";
import { lees, zetErbij, type Regel } from "./boodschappen.js";

const MAX = 1000;
interface Recept { id: string; naam: string; personen: number; nodig: string; maken: string; bron: string; gewijzigd: number }
const regelsVan = (tekst: string) => tekst.split("\n").map((r) => r.trim()).filter((r) => r && !/:$/.test(r)); // "Voor de saus:" is een kopje
/** De ingrediënten voor een ander aantal mensen. */
export const nodigVoor = (r: Pick<Recept, "nodig" | "personen">, personen: number): Regel[] => regelsVan(r.nodig).map((t) => { const x = lees(t); return { ...x, getal: x.getal === null ? null : (x.getal * personen) / r.personen }; });
export const personenVan = (groep: number, leden: number) => keuzesVan(groep).personen ?? Math.max(1, leden);

const tekstVan = (v: unknown): string => (typeof v === "string" ? v : Array.isArray(v) ? v.map(tekstVan).filter(Boolean).join("\n") : v && typeof v === "object" ? tekstVan((v as any).itemListElement ?? (v as any).text ?? (v as any).name ?? "") : "");
const ontdaan = (s: string) => platteTekst(s).split("\n").filter(Boolean).join("\n");
/** Bijna elke receptensite zet het recept ook als gegevens in de pagina (schema.org/Recipe). */
export function uitPagina(html: string): Omit<Recept, "id" | "bron" | "gewijzigd"> | null {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let blok: unknown; try { blok = JSON.parse(m[1]); } catch { continue; }
    const rij: any[] = [blok]; let stappen = 0;
    while (rij.length && stappen++ < 500) {
      const x = rij.shift();
      if (Array.isArray(x)) { rij.push(...x.slice(0, 100)); continue; }
      if (!x || typeof x !== "object") continue;
      if ([x["@type"]].flat().includes("Recipe")) {
        const naam = netjes(ontdaan(tekstVan(x.name)), 200), nodig = ontdaan(tekstVan(x.recipeIngredient ?? x.ingredients)).slice(0, 10_000);
        if (naam && nodig) return { naam, nodig, maken: ontdaan(tekstVan(x.recipeInstructions)).slice(0, 30_000), personen: Math.min(50, Math.max(1, Number(/\d+/.exec(tekstVan([x.recipeYield].flat().map(String)))?.[0]) || 4)) };
      }
      if (x["@graph"]) rij.push(x["@graph"]); if (x.mainEntity) rij.push(x.mainEntity);
    }
  }
  return null;
}

export function etenRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const mijn = (groep: number, nr: string) => {
    const r = db.prepare("SELECT id,naam,personen,nodig,maken,bron,gewijzigd FROM recepten WHERE id=? AND user_id=?").get(nr, groep) as Recept | undefined;
    if (!r) throw fout(404, "Dit recept bestaat niet meer");
    return r;
  };
  const velden = { naam: string(200), personen: { ...integer(1), maximum: 50 }, nodig: string(10_000), maken: string(30_000), bron: string(2000) };
  type Body = Partial<Omit<Recept, "id" | "gewijzigd">>;
  const net = (b: Body, oud?: Recept) => {
    const r = { naam: b.naam === undefined ? oud?.naam ?? "" : netjes(b.naam, 200), personen: b.personen ?? oud?.personen ?? 4, nodig: (b.nodig ?? oud?.nodig ?? "").replace(/\r/g, "").trim(), maken: (b.maken ?? oud?.maken ?? "").replace(/\r/g, "").trim(), bron: b.bron ?? oud?.bron ?? "" };
    if (!r.naam) throw fout(400, "Geef het recept een naam");
    if (r.bron && !/^https?:\/\//i.test(r.bron)) throw fout(400, "Dit is geen geldig webadres");
    return r;
  };

  app.get<{ Querystring: { q?: string } }>("/api/gezin/recepten", async (req) => {
    const t = thuis(req), vorige = dagVan();
    return db.prepare(`SELECT id,naam,personen,(SELECT MAX(dag) FROM weekmenu w WHERE w.recept_id=recepten.id AND w.dag<=?) AS laatst FROM recepten WHERE user_id=? ORDER BY naam COLLATE NOCASE LIMIT ${MAX}`).all(vorige, t.id);
  });
  app.get<{ Params: { id: string } }>("/api/gezin/recepten/:id", async (req) => mijn(thuis(req).id, req.params.id));
  app.post<{ Body: Body }>("/api/gezin/recepten", { schema: { body: object(velden, ["naam"]) } }, async (req) => {
    const t = thuis(req), r = net(req.body), nr = crypto.randomUUID();
    if ((db.prepare("SELECT COUNT(*) FROM recepten WHERE user_id=?").pluck().get(t.id) as number) >= MAX) throw fout(400, `Je kunt hooguit ${MAX} recepten bewaren`);
    db.prepare("INSERT INTO recepten VALUES (?,?,?,?,?,?,?,?)").run(nr, t.id, r.naam, r.personen, r.nodig, r.maken, r.bron, Date.now());
    return mijn(t.id, nr);
  });
  app.patch<{ Params: { id: string }; Body: Body }>("/api/gezin/recepten/:id", { schema: { body: object(velden) } }, async (req) => {
    const t = thuis(req), oud = mijn(t.id, req.params.id), r = net(req.body, oud);
    db.prepare("UPDATE recepten SET naam=?,personen=?,nodig=?,maken=?,bron=?,gewijzigd=? WHERE id=?").run(r.naam, r.personen, r.nodig, r.maken, r.bron, Date.now(), oud.id);
    return mijn(t.id, oud.id);
  });
  /** In het weekmenu blijft de naam staan. */
  app.delete<{ Params: { id: string } }>("/api/gezin/recepten/:id", async (req) => {
    const t = thuis(req), r = mijn(t.id, req.params.id);
    db.transaction(() => { db.prepare("UPDATE weekmenu SET tekst=?, recept_id=NULL WHERE recept_id=? AND user_id=?").run(r.naam, r.id, t.id); db.prepare("DELETE FROM recepten WHERE id=?").run(r.id); })();
    return { ok: true };
  });
  /** Een recept van een website lezen, om eerst na te kijken. Er wordt nog niets bewaard. */
  app.post<{ Body: { adres: string } }>("/api/gezin/recepten/ophalen", { schema: { body: object({ adres: string(2000) }, ["adres"]) } }, async (req) => {
    const t = thuis(req); checkRateLimit(`recept:${t.ik}`, 30);
    const a = await haalOp(req.body.adres, { accept: "text/html", max: 5 * 1024 * 1024, tijd: 15_000 }).catch((e) => { throw fout((e as { statusCode?: number }).statusCode ?? 502, (e as { statusCode?: number }).statusCode ? (e as Error).message : "Deze pagina is nu niet te lezen"); });
    const r = a.status < 400 ? uitPagina(a.tekst) : null;
    if (!r) throw fout(422, "Op deze pagina staat geen recept dat we kunnen lezen. Je kunt het wel zelf overnemen.");
    return { ...r, bron: req.body.adres.trim() };
  });

  // ───────── Het weekmenu ─────────
  app.get<{ Querystring: { van?: string } }>("/api/gezin/weekmenu", { schema: { querystring: object({ van: DAG_PATROON, gezin: string(20) }) } }, async (req) => {
    const t = thuis(req), van = req.query.van ?? dagVan();
    return { van, personen: personenVan(t.id, t.leden.length), dagen: week(t.id, van) };
  });
  app.put<{ Params: { dag: string }; Body: { recept?: string | null; tekst?: string } }>("/api/gezin/weekmenu/:dag", { schema: { params: object({ dag: DAG_PATROON }), body: object({ recept: { ...id, type: ["string", "null"] }, tekst: string(200) }) } }, async (req) => {
    const t = thuis(req), { dag } = req.params, recept = req.body.recept ? mijn(t.id, req.body.recept).id : null, tekst = recept ? "" : netjes(req.body.tekst ?? "", 200);
    if (!recept && !tekst) db.prepare("DELETE FROM weekmenu WHERE user_id=? AND dag=?").run(t.id, dag);
    else db.prepare("INSERT INTO weekmenu VALUES (?,?,?,?) ON CONFLICT(user_id,dag) DO UPDATE SET recept_id=excluded.recept_id, tekst=excluded.tekst").run(t.id, dag, recept, tekst);
    return week(t.id, dag, 1)[0];
  });
  /** De ingrediënten van één recept, of van alles op het menu in deze dagen, op de boodschappenlijst. */
  app.post<{ Body: { recept?: string; van?: string; tot?: string; personen?: number } }>("/api/gezin/weekmenu/boodschappen", { schema: { body: object({ recept: id, van: DAG_PATROON, tot: DAG_PATROON, personen: { ...integer(1), maximum: 50 } }) } }, async (req) => {
    const t = thuis(req), b = req.body, personen = b.personen ?? personenVan(t.id, t.leden.length), van = b.van ?? dagVan(), tot = b.tot ?? plus(van, 6);
    const recepten = b.recept ? [mijn(t.id, b.recept)] : (db.prepare("SELECT r.* FROM weekmenu w JOIN recepten r ON r.id=w.recept_id WHERE w.user_id=? AND w.dag BETWEEN ? AND ? ORDER BY w.dag").all(t.id, van, tot) as Recept[]);
    if (b.personen) zetKeuzes(t.id, { personen: b.personen });
    const regels = recepten.flatMap((r) => nodigVoor(r, personen));
    if (!regels.length) throw fout(400, "Er staan nog geen recepten met ingrediënten op het menu");
    return { aantal: zetErbij(t.id, t.ik, regels) };
  });
}
export const week = (groep: number, van: string, n = 7) => {
  const rij = new Map((db.prepare("SELECT w.dag, w.recept_id AS recept, COALESCE(r.naam, w.tekst) AS naam FROM weekmenu w LEFT JOIN recepten r ON r.id=w.recept_id WHERE w.user_id=? AND w.dag BETWEEN ? AND ?").all(groep, van, plus(van, n - 1)) as { dag: string; recept: string | null; naam: string }[]).map((r) => [r.dag, r]));
  return Array.from({ length: n }, (_, i) => rij.get(plus(van, i)) ?? { dag: plus(van, i), recept: null, naam: "" });
};
