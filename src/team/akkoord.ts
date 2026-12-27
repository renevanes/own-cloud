/**
 * Akkoord vragen op een bestand. Bij elk antwoord staat welke versie iemand voor zich had: wijzigt het bestand daarna, dan is te zien
 * dat het akkoord over een eerdere versie ging, en kan diegene opnieuw antwoorden.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { access } from "../bestanden/delen.js";
import { db } from "../db.js";
import { magGedeeld } from "../kluis/plek.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { schrijf } from "../rollen/logboek.js";
import { parseDay } from "../taken/store.js";
import { collegas, DEEL, fout, naam } from "./mensen.js";

registreerSoort({ id: "team.akkoord", onderdeel: "team", deel: DEEL, naam: "Iemand vraagt je akkoord", uitleg: "Op een bestand, bijvoorbeeld een offerte of een beleidsstuk.", direct: true });
registreerSoort({ id: "team.antwoord", onderdeel: "team", deel: DEEL, naam: "Antwoord op je vraag om akkoord", uitleg: "Iemand is akkoord of juist niet.", direct: true });

interface Rij { id: number; user_id: number; bestand: number; naam: string; vraag: string; tot: string | null; created: number }
interface Wie { akkoord_id: number; user_id: number; goed: number | null; reden: string; versie: string | null; at: number | null }
const MAX_OPEN = 500, LIJST = 50;

const wieVan = (id: number) => db.prepare("SELECT * FROM akkoord_wie WHERE akkoord_id = ? ORDER BY user_id").all(id) as Wie[];
function toon(r: Rij, ik: number) {
  const mag = access(r.bestand, ik), f = mag && !mag.file.deleted_at ? mag.file : null;
  const wie = wieVan(r.id).map((w) => ({ id: w.user_id, naam: naam(w.user_id), ik: w.user_id === ik, antwoord: w.goed === null ? null : !!w.goed, reden: w.reden, op: w.at, oud: w.goed !== null && !!f && w.versie !== f.sha256 }));
  return { id: r.id, bestand: f ? { id: f.id, naam: f.name, versie: f.sha256 } : null, naam: f?.name ?? r.naam, vraag: r.vraag, tot: r.tot, gemaakt: r.created, van: { id: r.user_id, naam: naam(r.user_id), ik: r.user_id === ik }, wie };
}
const haal = (id: unknown) => db.prepare("SELECT * FROM akkoorden WHERE id = ?").get(Number(id)) as Rij | undefined;

/** Waar iemand nog op moet antwoorden. */
export const openAkkoorden = (ik: number) => db.prepare("SELECT COUNT(*) FROM akkoord_wie WHERE user_id = ? AND goed IS NULL").pluck().get(ik) as number;

export function akkoordRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { voor?: "mij" | "door"; vanaf?: number } }>("/api/team/akkoord", { schema: { querystring: object({ voor: { enum: ["mij", "door"] }, vanaf: integer(0, 100_000) }) } }, async (req) => {
    const ik = uid(req), door = req.query.voor === "door";
    const rijen = db.prepare(door ? "SELECT * FROM akkoorden WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?"
      : "SELECT a.* FROM akkoorden a JOIN akkoord_wie w ON w.akkoord_id = a.id WHERE w.user_id = ? ORDER BY w.goed IS NOT NULL, a.id DESC LIMIT ? OFFSET ?").all(ik, LIJST + 1, req.query.vanaf ?? 0) as Rij[];
    return { items: rijen.slice(0, LIJST).map((r) => toon(r, ik)), meer: rijen.length > LIJST };
  });

  /** Wie het bestand nog niet heeft, krijgt het te lezen. Dat kan alleen als het van de vrager zelf is. */
  app.post<{ Body: { bestand: number; wie: number[]; vraag?: string; tot?: string | null } }>("/api/team/akkoord", {
    schema: { body: object({ bestand: integer(1), wie: list(integer(1), 50), vraag: string(1000), tot: { type: ["string", "null"], maxLength: 10 } }, ["bestand", "wie"]) },
  }, async (req) => {
    const ik = uid(req), b = req.body, mag = access(b.bestand, ik), wie = collegas(b.wie).filter((w) => w !== ik);
    if (!mag || mag.file.deleted_at) throw fout(404, "Dit bestand bestaat niet meer");
    if (mag.file.is_folder) throw fout(400, "Kies een bestand, geen map");
    if (!wie.length) throw fout(400, "Kies minstens één ander");
    if (b.tot) parseDay(b.tot);
    if ((db.prepare("SELECT COUNT(*) FROM akkoorden WHERE user_id = ?").pluck().get(ik) as number) >= MAX_OPEN) throw fout(400, "Je hebt te veel vragen om akkoord. Haal er eerst een paar weg.");
    const zonder = wie.filter((w) => !access(b.bestand, w));
    if (zonder.length && !mag.owner) throw fout(400, `${naam(zonder[0])} kan dit bestand niet openen. Vraag de eigenaar om het te delen.`);
    if (zonder.length) magGedeeld(mag.file.user_id, b.bestand);
    const id = db.transaction(() => {
      for (const w of zonder) {
        db.prepare("INSERT INTO resource_shares VALUES (?,'file',?,?,?,'read','accepted',?) ON CONFLICT(kind,resource_id,member_id) DO UPDATE SET status='accepted'").run(crypto.randomUUID(), b.bestand, ik, w, Date.now());
        schrijf(ik, { soort: "deelt", over: w, detail: "file" });
      }
      const n = Number(db.prepare("INSERT INTO akkoorden (user_id,bestand,naam,vraag,tot,created) VALUES (?,?,?,?,?,?)").run(ik, b.bestand, mag.file.name, b.vraag?.trim() ?? "", b.tot || null, Date.now()).lastInsertRowid);
      for (const w of wie) db.prepare("INSERT INTO akkoord_wie (akkoord_id,user_id) VALUES (?,?)").run(n, w);
      return n;
    })();
    for (const w of wie) meld(w, "team.akkoord", { titel: `${naam(ik)} vraagt je akkoord`, tekst: mag.file.name, link: "deel/team/akkoord", sleutel: `akkoord:${id}` });
    return { id };
  });

  /** `versie` is wat je voor je had. Is het bestand intussen anders, dan moet je eerst opnieuw kijken. */
  app.post<{ Params: { id: string }; Body: { goed: boolean; versie: string; reden?: string } }>("/api/team/akkoord/:id/antwoord", {
    schema: { body: object({ goed: { type: "boolean" }, versie: string(64), reden: string(1000) }, ["goed", "versie"]) },
  }, async (req) => {
    const ik = uid(req), r = haal(req.params.id), w = r && wieVan(r.id).find((x) => x.user_id === ik), b = req.body;
    if (!r || !w) throw fout(404, "Deze vraag bestaat niet meer");
    const f = access(r.bestand, ik)?.file;
    if (!f || f.deleted_at) throw fout(404, "Dit bestand bestaat niet meer");
    if (f.sha256 !== b.versie) throw fout(409, "Het bestand is net gewijzigd. Bekijk het eerst opnieuw.");
    if (w.goed !== null && w.versie === f.sha256) throw fout(409, "Je hebt al geantwoord");
    if (!b.goed && !b.reden?.trim()) throw fout(400, "Schrijf kort op wat er anders moet");
    db.prepare("UPDATE akkoord_wie SET goed=?, reden=?, versie=?, at=? WHERE akkoord_id=? AND user_id=?").run(Number(b.goed), b.reden?.trim() ?? "", f.sha256, Date.now(), r.id, ik);
    meld(r.user_id, "team.antwoord", { titel: b.goed ? `${naam(ik)} is akkoord` : `${naam(ik)} is niet akkoord`, tekst: f.name, link: "deel/team/akkoord/door" });
    return toon(r, ik);
  });

  /** Het bestand en wie het kan lezen blijven zoals ze zijn. */
  app.delete<{ Params: { id: string } }>("/api/team/akkoord/:id", async (req) => {
    const r = haal(req.params.id); if (!r || r.user_id !== uid(req)) throw fout(404, "Deze vraag bestaat niet meer");
    db.transaction(() => { db.prepare("DELETE FROM akkoord_wie WHERE akkoord_id = ?").run(r.id); db.prepare("DELETE FROM akkoorden WHERE id = ?").run(r.id); })();
    return { ok: true };
  });
}
