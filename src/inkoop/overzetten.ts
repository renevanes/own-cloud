/**
 * Facturen verhuizen uit René Tools. Tools maakt een lijst (dossier.csv) en legt kopieën van de pdf's in een map; die geef je allebei
 * hier. In de lijst staat de vingerafdruk van elke pdf, dus we weten precies welke bij welke regel hoort en welke er nog ontbreken.
 * Wat je in Tools al had nagekeken, hoef je hier niet nog eens te doen, behalve als er iets niet klopt. Bij Tools verandert er niets.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { object } from "../apiContract.js";
import { freeName, trash } from "../bestanden/store.js";
import { ensureLocal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { parseDay } from "../taken/store.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup } from "../werk/basis.js";
import { plat } from "../zoeken.js";
import { adminMap, anderIban, CATEGORIEEN, drainInkoop, dubbelen, kaal, keurGoed, legNeer, naLezen, opslaan, wijzig, type Rij, type Velden } from "./index.js";
import { getFile, type FileRow } from "../bestanden/basis.js";

export const OVERZETTEN_FEATURE = "inkoop-overzetten-v1";
registreerVertrek({ id: "inkoop-overzet", naam: "Facturen die je uit René Tools verhuist", eigen: true, tabellen: ["inkoop_overzet"] });
const dicht = () => !!runtime.featuresBlocked() || !!runtime.featureMissing(OVERZETTEN_FEATURE);

// ───────── De lijst uit Tools ─────────

export interface Regel { sha: string; naam: string; leverancier: string; nummer: string; datum: string | null; vervalt: string | null; betaald: string | null; incl: number | null; btw: number | null; categorie: string; soort: string; notitie: string; bron: string; voldaan: boolean }
/** Een csv met puntkomma's en aanhalingstekens, zoals Tools en Excel hem schrijven. */
export function leesCsv(tekst: string, scheiding = ";"): string[][] {
  const rijen: string[][] = [[""]]; let binnen = false; const t = tekst.replace(/^\ufeff/, "");
  for (let i = 0; i < t.length; i++) {
    const c = t[i], rij = rijen[rijen.length - 1];
    if (binnen) { if (c !== '"') rij[rij.length - 1] += c; else if (t[i + 1] === '"') { rij[rij.length - 1] += '"'; i++; } else binnen = false; }
    else if (c === '"') binnen = true; else if (c === scheiding) rij.push(""); else if (c === "\n") rijen.push([""]); else if (c !== "\r") rij[rij.length - 1] += c;
  }
  return rijen.filter((r) => r.length > 1 || r[0] !== "");
}
const dagOf = (s: string) => { try { parseDay(s); return s; } catch { return null; } };
const geldOf = (s: string) => (/^-?\d{1,8}(,\d{1,2})?$/.test(s) ? Math.round(Number(s.replace(",", ".")) * 100) : null);
/** In Tools typ je de categorie zelf. Wat we niet herkennen, komt in de notitie. */
const SOORTEN: [RegExp, (typeof CATEGORIEEN)[number]][] = [[/telefoon|internet|mobiel/, "telefoon"], [/software|hosting|licentie|abonnement/, "software"], [/kantoor/, "kantoor"], [/brandstof|benzine|auto|parkeren|vervoer/, "vervoer"], [/reis|reizen|hotel|trein|vlieg/, "reizen"], [/eten|lunch|diner|horeca|restaurant/, "eten"],
  [/opleiding|cursus|studie|boeken/, "opleiding"], [/reclame|marketing|adverten/, "reclame"], [/verzeker/, "verzekering"], [/huur/, "huur"], [/^pand|onroerend/, "pand"], [/advies|boekhoud|accountant|notaris|advoca/, "advies"], [/inkoop|materiaal/, "inkoop"]];
export function leesDossier(tekst: string): Regel[] {
  const [kop, ...rijen] = leesCsv(tekst), plek = new Map((kop ?? []).map((k, i) => [k.trim(), i]));
  if (!["Leverancier", "Factuurnummer", "Factuurdatum", "Bedrag", "SHA-256"].every((k) => plek.has(k))) throw fail(400, "Dit is niet de lijst uit Tools. Kies het bestand dossier.csv.");
  return rijen.flatMap((r) => {
    // Tools zet een ' voor iets dat in Excel een formule zou zijn.
    const v = (k: string, max = 200) => (r[plek.get(k) ?? -1] ?? "").replace(/^'(?=[=+\-@])/, "").trim().slice(0, max), sha = v("SHA-256").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) return [];
    const eigen = v("Categorie", 100), soort = SOORTEN.find(([re]) => re.test(eigen.toLowerCase()))?.[1] ?? "";
    return [{ sha, naam: v("Bestand"), leverancier: v("Leverancier"), nummer: v("Factuurnummer", 60), datum: dagOf(v("Factuurdatum")), vervalt: dagOf(v("Uiterste betaaldatum")), betaald: dagOf(v("Betaald op")), incl: geldOf(v("Bedrag")), btw: geldOf(v("Btw")), categorie: soort, soort: eigen, notitie: v("Notitie", 4000), bron: v("Bron", 20), voldaan: !!v("Betaalwijze") }];
  });
}

// ───────── Koppelen ─────────

interface Overzet { user_id: number; sha256: string; rij: string; file_id: number | null; inkoop_id: string | null }
const koppel = (o: Overzet, id: string) => db.prepare("UPDATE inkoop_overzet SET inkoop_id = ? WHERE user_id = ? AND sha256 = ?").run(id, o.user_id, o.sha256);
const naamGelijk = (a: string, b: string) => { const x = plat(a), y = plat(b); return !!x && !!y && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `)); };
/** Al hier zonder dat je de pdf bracht, bijvoorbeeld uit je mail: hetzelfde nummer, en dezelfde naam of hetzelfde bedrag. */
const alHier = (me: number, r: Regel) => (r.nummer ? (db.prepare("SELECT * FROM inkoop WHERE user_id = ? AND nummer <> '' AND status <> 'geen' ORDER BY status = 'goed' DESC, gemaakt").all(me) as Rij[]).find((x) => kaal(x.nummer) === kaal(r.nummer) && (naamGelijk(x.leverancier, r.leverancier) || (r.incl !== null && x.incl === r.incl && x.datum === r.datum))) : undefined);
/** Neemt over wat Tools wist. Goedkeuren doen we alleen als alles er is en niets elkaar tegenspreekt. */
async function neemOver(me: number, rij: Rij, r: Regel) {
  if (rij.status === "goed") return;
  const notitie = [r.notitie, r.soort && !r.categorie ? `Soort in Tools: ${r.soort}` : ""].filter(Boolean).join("\n");
  const body: Velden = { ...(r.leverancier ? { leverancier: r.leverancier } : {}), ...(r.nummer ? { nummer: r.nummer } : {}), ...(r.datum ? { datum: r.datum } : {}), ...(r.vervalt ? { vervalt: r.vervalt } : {}), ...(r.incl !== null ? { incl: r.incl } : {}), ...(r.btw !== null && (r.incl === null || Math.abs(r.btw) <= Math.abs(r.incl)) ? { btw: r.btw } : {}), ...(r.categorie ? { categorie: r.categorie } : {}), ...(r.betaald ? { betaald: r.betaald } : {}), ...(notitie ? { notitie } : {}), ...(r.voldaan ? { betalen: "vanzelf" } : {}) };
  // De btw die wij lazen hoort bij het bedrag dat wij lazen, niet bij een ander bedrag uit Tools.
  if (r.incl !== null && r.btw === null && rij.incl !== r.incl) body.btw = null;
  const vreemd = anderIban(rij) || (r.incl !== null && rij.incl !== null && r.incl !== rij.incl), heel = !!(r.leverancier && r.datum && r.incl !== null);
  // Lukt bewaren niet (het bestand is er niet meer), dan kijk jij er zelf naar.
  if (heel && !vreemd) try { return await keurGoed(me, rij.id, body); } catch (e) { console.error("overzetten:", (e as Error).message); }
  opslaan({ ...wijzig(rij, body), status: "nieuw" });
}
const bezig = new Set<number>();
export async function koppelRonde(me: number, eind: number): Promise<void> {
  if (dicht() || bezig.has(me)) return; bezig.add(me);
  try {
    for (const o of db.prepare("SELECT * FROM inkoop_overzet WHERE user_id = ? AND inkoop_id IS NULL ORDER BY gemaakt").all(me) as Overzet[]) {
      if (Date.now() > eind || !runtime.isLeader()) return;
      const r = JSON.parse(o.rij) as Regel;
      try {
        const eigen = o.file_id ? getFile(o.file_id) : undefined;
        if (o.file_id && (!eigen || eigen.deleted_at)) { db.prepare("UPDATE inkoop_overzet SET file_id = NULL WHERE user_id = ? AND sha256 = ?").run(me, o.sha256); continue; } // weggegooid voor hij gelezen was: hij ontbreekt weer
        if (o.file_id) {
          const rij = db.prepare("SELECT * FROM inkoop WHERE user_id = ? AND soort = 'bestand' AND ding = ?").get(me, o.file_id) as Rij | undefined;
          if (!rij) { if (db.prepare("SELECT 1 FROM inkoop_gezien WHERE soort = 'bestand' AND ding = ?").get(o.file_id)) koppel(o, ""); continue; } // zelf gemaakt en dus al bij Verkoop
          // Staat hij al vast, dan is een tweede niet nodig.
          const zelfde = r.nummer ? dubbelen(me, { id: rij.id, leverancier: r.leverancier, leverancier_id: rij.leverancier_id, nummer: r.nummer, datum: r.datum, incl: r.incl }).map((d) => db.prepare("SELECT * FROM inkoop WHERE id = ?").get(d.id) as Rij).find((d) => d.status === "goed" && d.incl === r.incl) : undefined;
          if (zelfde && rij.status !== "goed") { db.transaction(() => { opslaan({ ...rij, status: "geen" }); trash(eigen!); koppel(o, zelfde.id); })(); continue; }
          await neemOver(me, rij, r); koppel(o, rij.id); continue;
        }
        const rij = alHier(me, r); if (rij) { await neemOver(me, rij, r); koppel(o, rij.id); continue; }
        // Misschien staat de pdf al ergens in Bestanden.
        const f = db.prepare("SELECT * FROM files WHERE user_id = ? AND sha256 = ? AND is_folder = 0 AND deleted_at IS NULL AND lower(name) LIKE '%.pdf' LIMIT 1").get(me, o.sha256) as FileRow | undefined, local = f?.path ? await ensureLocal(f.path) : null;
        if (f && local) await binnenLeggen(me, o, fs.readFileSync(local), r.naam || f.name);
      } catch (e) { console.error("overzetten:", (e as Error).message); }
    }
  } finally { bezig.delete(me); }
}
naLezen.push(koppelRonde);
async function binnenLeggen(me: number, o: Overzet, inhoud: Buffer, naam: string) {
  const map = adminMap(me, ["Binnen"]); let vrij: string; try { vrij = freeName(me, map, naam, false); } catch { vrij = freeName(me, map, "Factuur uit Tools.pdf", false); }
  const f = await legNeer(me, inhoud, map, vrij); db.prepare("UPDATE inkoop_overzet SET file_id = ? WHERE user_id = ? AND sha256 = ?").run(f.id, o.user_id, o.sha256);
}

// ───────── De app ─────────

export function stand(me: number) {
  const alles = db.prepare("SELECT o.*, i.status FROM inkoop_overzet o LEFT JOIN inkoop i ON i.id = o.inkoop_id WHERE o.user_id = ?").all(me) as (Overzet & { status: Rij["status"] | null })[];
  const sites = new Set((db.prepare("SELECT naam FROM inkoop_websites WHERE user_id = ?").pluck().all(me) as string[]).map(plat)), regels = alles.map((o) => ({ o, r: JSON.parse(o.rij) as Regel }));
  const mist = regels.filter(({ o }) => o.inkoop_id === null && !o.file_id).map(({ r }) => ({ leverancier: r.leverancier, nummer: r.nummer, datum: r.datum, incl: r.incl, naam: r.naam })).sort((a, b) => (b.datum ?? "").localeCompare(a.datum ?? ""));
  return { totaal: alles.length, klaar: alles.filter((o) => o.inkoop_id !== null && o.status !== "nieuw").length, nakijken: alles.filter((o) => o.status === "nieuw").length, lezen: alles.filter((o) => o.inkoop_id === null && o.file_id).length, mist,
    websites: [...new Set(regels.filter(({ r }) => r.bron === "website" && r.leverancier).map(({ r }) => r.leverancier))].filter((n) => !sites.has(plat(n))).sort((a, b) => a.localeCompare(b)) };
}
const MAX = 30 * 1024 * 1024;

export function overzetRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Verhuizen kan zodra alle dataservers de nieuwste versie draaien." });
  });
  app.get("/api/inkoop-overzetten", async (req) => { const me = uid(req), s = stand(me); if (s.lezen) void drainInkoop().catch(() => {}); return s; });
  /** De lijst uit Tools. Nog een keer met een nieuwere lijst mag: wat al verhuisd is, blijft zo. */
  app.post<{ Body: { tekst: string } }>("/api/inkoop-overzetten/lijst", { schema: { body: object({ tekst: { type: "string", minLength: 1, maxLength: 8_000_000 } }, ["tekst"]) } }, async (req) => {
    const me = uid(req), regels = leesDossier(req.body.tekst), nu = Date.now(); if (!regels.length) throw fail(400, "In deze lijst staan geen facturen."); if (regels.length > 10_000) throw fail(400, "In deze lijst staan te veel facturen.");
    db.transaction(() => { const zet = db.prepare("INSERT INTO inkoop_overzet (user_id, sha256, rij, gemaakt) VALUES (?,?,?,?) ON CONFLICT(user_id, sha256) DO UPDATE SET rij = excluded.rij WHERE inkoop_id IS NULL"); for (const r of regels) zet.run(me, r.sha, JSON.stringify(r), nu); })();
    await koppelRonde(me, Date.now() + 4000); return stand(me);
  });
  /** Eén pdf. Staat hij niet in de lijst, dan zeggen we dat; hij komt dan niet vanzelf in je administratie. */
  app.post("/api/inkoop-overzetten/pdf", async (req) => {
    const me = uid(req), deel = await req.file({ limits: { fileSize: MAX } }); if (!deel) throw fail(400, "Er kwam geen bestand mee.");
    const inhoud = await deel.toBuffer(); if (inhoud.subarray(0, 1024).indexOf("%PDF-") < 0) throw fail(400, "Dit is geen pdf.");
    const sha = crypto.createHash("sha256").update(inhoud).digest("hex"), o = db.prepare("SELECT * FROM inkoop_overzet WHERE user_id = ? AND sha256 = ?").get(me, sha) as Overzet | undefined;
    if (!o) return { uitslag: "onbekend" }; if (o.file_id || o.inkoop_id !== null) return { uitslag: "gehad" };
    await binnenLeggen(me, o, inhoud, (JSON.parse(o.rij) as Regel).naam || deel.filename || "Factuur uit Tools.pdf"); return { uitslag: "nieuw" };
  });
  /** Klaar: alleen de lijst weg. De facturen die verhuisd zijn, blijven. */
  app.delete("/api/inkoop-overzetten", async (req) => { db.prepare("DELETE FROM inkoop_overzet WHERE user_id = ?").run(uid(req)); return { ok: true }; });
}
