/**
 * Een computer koppelen, zonder dat iemand een wachtwoord hoeft over te typen.
 *
 * Het programma opent de browser op je eigen cloud. Daar ben je ingelogd, zie je welke computer het is en geef je akkoord. De cloud
 * stuurt de browser dan met een code terug naar het programma, op dezelfde computer (127.0.0.1), en het programma wisselt die in voor
 * zijn eigen sleutel. Dat kan alleen het programma dat begon: de code hoort bij een geheim dat de computer nooit uit is geweest (PKCE,
 * RFC 7636 en RFC 8252). Een vreemde die je een link stuurt krijgt dus niets, ook niet als je akkoord geeft: de code komt op jouw computer aan.
 *
 * Codes leven één minuut en staan alleen in het geheugen van de leider, waar elk verzoek heen gaat.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { passwordHashOf, uid, verifyPassword } from "../auth.js";
import { db } from "../db.js";
import { secondFactor } from "../security/account.js";
import { noteer } from "../security/logboek.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser } from "../users.js";
import { computersDicht, computersVan, GELDIG, hash, MAX_COMPUTERS, SYSTEMEN } from "./basis.js";

const LEEFT = 60_000, MAX_OPEN = 1000;
interface Akkoord { user: number; gen: number; naam: string; systeem: string; uitdaging: string; tot: number }
const open = new Map<string, Akkoord>();
const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export function koppelRoutes(app: FastifyInstance) {
  app.post<{ Body: { naam: string; systeem: string; poort: number; uitdaging: string; staat: string; password: string; code?: string } }>("/api/security/computers", {
    schema: { body: object({ naam: string(60), systeem: { enum: [...SYSTEMEN] }, poort: integer(1024, 65535), uitdaging: { type: "string", pattern: "^[\\w-]{43}$" }, staat: { type: "string", pattern: "^[\\w-]{16,100}$" }, password: string(1024), code: string(100) }, ["naam", "systeem", "poort", "uitdaging", "staat", "password"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, dicht = computersDicht(), nu = Date.now(); if (dicht) throw fout(503, dicht);
    checkRateLimit(`security:${me}`);
    const klopt = passwordHashOf(me); if (!klopt || !verifyPassword(b.password, klopt) || !secondFactor(me, b.code ?? "")) throw fout(400, "Controleer je wachtwoord en tweede inlogcode");
    if (computersVan(me).length >= MAX_COMPUTERS) throw fout(400, `Je kunt hooguit ${MAX_COMPUTERS} computers koppelen. Koppel er eerst een los.`);
    for (const [k, a] of open) if (a.tot < nu || open.size >= MAX_OPEN) open.delete(k);
    const code = crypto.randomBytes(32).toString("base64url"), naam = b.naam.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim() || "Computer";
    open.set(hash(code), { user: me, gen: getUser(me)!.sessionGen, naam, systeem: b.systeem, uitdaging: b.uitdaging, tot: nu + LEEFT });
    return { url: `http://127.0.0.1:${b.poort}/klaar?${new URLSearchParams({ code, staat: b.staat })}` };
  });
}

/** Het programma wisselt de code in. Een code werkt één keer, ook als het geheim niet klopt. */
export function wisselIn(code: string, geheim: string, van: { ip: string; ua?: string }): { id: string; sleutel: string; naam: string; wie: string } {
  const a = open.get(hash(code)); open.delete(hash(code));
  const u = a && getUser(a.user);
  if (!a || !u || a.tot < Date.now() || u.status !== "active" || u.sessionGen !== a.gen || crypto.createHash("sha256").update(geheim).digest("base64url") !== a.uitdaging) throw fout(400, "Het koppelen duurde te lang of is al gebruikt. Begin opnieuw in het programma.");
  const id = crypto.randomUUID(), sleutelId = crypto.randomUUID(), sleutel = crypto.randomBytes(32).toString("base64url"), nu = Date.now();
  db.transaction(() => {
    // Wat al losgekoppeld was, hoeft er niet meer te staan.
    db.prepare("DELETE FROM computers WHERE user_id = ? AND sleutel NOT IN (SELECT id FROM app_credentials WHERE user_id = ?)").run(a.user, a.user);
    db.prepare("INSERT INTO app_credentials VALUES (?,?,?,?,?,?,?,?)").run(sleutelId, a.user, hash(sleutel), `Computer ${a.naam}`, JSON.stringify(["bestanden"]), nu, nu + GELDIG, u.sessionGen);
    db.prepare("INSERT INTO computers (id, user_id, sleutel, naam, systeem, gezien, created) VALUES (?,?,?,?,?,?,?)").run(id, a.user, sleutelId, a.naam, a.systeem, nu, nu);
  })();
  noteer(a.user, "app-bij", { ...van, detail: `Computer ${a.naam}` });
  return { id, sleutel: `pc-${id}.${sleutel}`, naam: a.naam, wie: u.address || u.name };
}
