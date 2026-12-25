/**
 * Het keukenscherm: een tablet aan de muur met de dag van het gezin. Zo'n scherm is van niemand, dus het logt niet in als een persoon.
 * Een ouder koppelt het met een code en het krijgt een eigen sleutel, die alleen dit ene scherm opent. Het laat zien wat van het
 * gezin zelf is (de agenda van het gezin, en agenda's die met het gezin zijn gedeeld), en kan alleen afvinken en iets op de
 * boodschappenlijst zetten. Geld, gegevens en namen van wie mailt staan er niet op.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import QRCode from "qrcode";
import { object, string } from "../apiContract.js";
import { esc, html, linkPaginas, sha, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { groep } from "../groepen/index.js";
import { visitorKey } from "../net.js";
import { schrijf } from "../rollen/logboek.js";
import { strafpunt } from "../security/blokkade.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { publicBase } from "../settingsRoutes.js";
import { streek, taalVan } from "../taal/index.js";
import { registreerVertrek } from "../vertrek/index.js";
import { dagVan, fout, gezinDicht, gezinSetup, ledenLijst, netjes, ouder, type Thuis } from "./basis.js";
import { lees, sleutel, zetErbij, type Boodschap } from "./boodschappen.js";
import { feesten, weekVan } from "./week.js";
import { klusjesOp, vinkKlusAf, type Beurt } from "./klusjes.js";
import { briefjes } from "./prikbord.js";

const PAD = "/d/keuken", KOEKJE = "keuken", KWARTIER = 15 * 60_000, MAX = 10, JAAR = 365 * 864e5;
export const KEUKEN_FEATURE = "keuken-v1";
interface Scherm { id: string; user_id: number; naam: string; door: number; code_tot: number | null; sleutel_hash: string | null; gemaakt: number; laatst: number | null }
registreerVertrek({ id: "keuken", naam: "Keukenscherm", tabellen: ["keukenschermen"], eigen: true });

/** Voor "Wie heeft toegang": elk gekoppeld scherm, met het gezin waar het van is. */
export const schermen = (groepId?: number) => db.prepare(`SELECT * FROM keukenschermen WHERE sleutel_hash IS NOT NULL ${groepId ? "AND user_id=?" : ""} ORDER BY gemaakt, id`).all(...(groepId ? [groepId] : [])) as Scherm[];
export const ontkoppel = (id: string) => db.prepare("DELETE FROM keukenschermen WHERE id=? RETURNING user_id, door").get(id) as { user_id: number; door: number } | undefined;
const eis = () => { if (runtime.featureMissing(KEUKEN_FEATURE)) throw fout(503, "Je servers worden nog bijgewerkt. Een keukenscherm kan daarna."); };

export function keukenRoutes(app: FastifyInstance) {
  gezinSetup(app);
  const lijst = (t: Thuis) => schermen(t.id).map((s) => ({ id: s.id, naam: s.naam, gemaakt: s.gemaakt, laatst: s.laatst }));
  app.get("/api/gezin/schermen", async (req) => lijst(ouder(req)));
  /** Het antwoord bevat de code één keer (zie ook operations.ts). */
  app.post<{ Body: { naam: string } }>("/api/gezin/schermen", { schema: { body: object({ naam: string(60) }, ["naam"]) } }, async (req) => {
    eis(); const t = ouder(req), nu = Date.now(), code = String(crypto.randomInt(1e8)).padStart(8, "0"), adres = `${publicBase(req)}${PAD}`; checkRateLimit(`keukennieuw:${t.ik}`, 20, 3600_000);
    db.prepare("DELETE FROM keukenschermen WHERE sleutel_hash IS NULL AND (user_id=? OR code_tot<?)").run(t.id, nu);
    if (schermen(t.id).length >= MAX) throw fout(400, `Je kunt hooguit ${MAX} schermen koppelen`);
    db.prepare("INSERT INTO keukenschermen (id,user_id,naam,door,code_hash,code_tot,gemaakt) VALUES (?,?,?,?,?,?,?)").run(crypto.randomUUID(), t.id, netjes(req.body.naam, 60) || "Keuken", t.ik, sha(code), nu + KWARTIER, nu);
    return { code, adres, qr: await QRCode.toDataURL(`${adres}?code=${code}`, { margin: 1 }) };
  });
  app.delete<{ Params: { id: string } }>("/api/gezin/schermen/:id", async (req) => { const t = ouder(req); if (!schermen(t.id).some((s) => s.id === req.params.id)) throw fout(404, "Dit scherm is al ontkoppeld"); ontkoppel(req.params.id); return lijst(t); });
}

/** Een klusje met een beloning dat van niemand is: hier is niet te zien wie het deed. */
const vanWie = (k: Beurt) => k.wie === null && (k.centen > 0 || k.sterren > 0);

// ───────── De pagina op de tablet ─────────

export async function keukenPagina(app: FastifyInstance) {
  linkPaginas(app);
  const stil = { logLevel: "silent" as const };
  app.addHook("onRequest", async (req) => { checkRateLimit(`keuken:${visitorKey(req.ip)}`, 6000); });
  const koekje = (reply: FastifyReply, waarde: string) => reply.setCookie(KOEKJE, waarde, { path: PAD, httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production", expires: new Date(Date.now() + JAAR) });
  function wieIsDit(req: FastifyRequest): Scherm | null {
    const s = req.cookies[KOEKJE]; if (!s || s.length > 100 || !onderdeelAan("thuis")) return null;
    const r = db.prepare("SELECT * FROM keukenschermen WHERE sleutel_hash=?").get(sha(s)) as Scherm | undefined;
    if (!r || !groep(r.user_id)) return null;
    if (runtime.isLeader() && !runtime.featuresBlocked() && (r.laatst ?? 0) < Date.now() - 6 * 3600_000) db.prepare("UPDATE keukenschermen SET laatst=? WHERE id=?").run(Date.now(), r.id);
    return r;
  }
  const thuisVoor = (s: Scherm): Thuis => ({ id: s.user_id, naam: groep(s.user_id)!.naam, ik: s.door, ouder: false, leden: ledenLijst(s.user_id) });
  const koppel = (reply: FastifyReply, code = "", mis = false, z = zegIn(reply)) => html(reply.code(mis ? 403 : 200), z("Keukenscherm"), `<h1>${z("Keukenscherm koppelen")}</h1><p>${z("Een ouder maakt een code: open Gezin, tik op Wie hoort erbij en kies Keukenscherm.")}</p>${mis ? `<p class="fout">${z("Deze code klopt niet, of is ouder dan een kwartier.")}</p>` : ""}<form method="post" action="${PAD}/koppel"><label>${z("Code van 8 cijfers")}<input name="code" inputmode="numeric" autocomplete="off" required maxlength="12" value="${esc(code)}"></label><button>${z("Koppelen")}</button></form>`);

  function scherm(req: FastifyRequest, reply: FastifyReply, s: Scherm) {
    const t = thuisVoor(s), z = zegIn(reply), streekje = streek(taalVan(req)), nu = dagVan(), wie = (id: number | null) => t.leden.find((l) => l.id === id)?.naam.split(" ")[0] ?? "";
    const datum = (dag: string, o: Intl.DateTimeFormatOptions) => new Date(`${dag}T12:00:00Z`).toLocaleDateString(streekje, { timeZone: "Europe/Amsterdam", ...o }), tijd = (ms: number) => new Date(ms).toLocaleTimeString(streekje, { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hour12: false });
    const agendas = db.prepare("SELECT id FROM calendars WHERE user_id=? UNION SELECT resource_id FROM groep_delingen WHERE groep_id=? AND kind='calendar'").pluck().all(t.id, t.id) as number[];
    const dagen = weekVan(t, nu, 5, agendas), jarig = feesten(t.id, nu, 8), klusjes = klusjesOp(t, nu).filter((k) => !vanWie(k) || k.klaar), boodschappen = db.prepare("SELECT id,naam,aantal FROM boodschappen WHERE user_id=? AND af IS NULL ORDER BY gemaakt, id").all(t.id) as Boodschap[];
    const vink = (soort: string, id: string, naam: string, sub: string, klaar = false) => `<li${klaar ? ' class="af"' : ""}><form method="post" action="${PAD}/${soort}"><input type="hidden" name="id" value="${esc(id)}"><button aria-label="${esc(z(klaar ? `${naam} is klaar` : `${naam} afvinken`))}"${klaar ? " disabled" : ""}><i></i><span>${esc(naam)}${sub ? `<small>${esc(sub)}</small>` : ""}</span></button></form></li>`;
    const blok = (kop: string, inhoud: string) => `<section><h2>${z(kop)}</h2>${inhoud}</section>`;
    const punten = (d: (typeof dagen)[number]) => d.items.map((i) => `<li><b>${i.heleDag ? z("Hele dag") : tijd(i.begin)}</b><span>${esc(i.titel)}${i.wie.length ? `<small>${esc(i.wie.map(wie).filter(Boolean).join(", "))}</small>` : ""}</span></li>`).join("");
    const feest = jarig.map((j) => `<li><b>${j.dag === nu ? z("Vandaag") : esc(datum(j.dag, { weekday: "short" }))}</b><span>${esc(z(`${j.naam} is jarig`))}</span></li>`).join("");
    return html(reply, t.naam, `<header><time id="klok">${tijd(Date.now())}</time><h1>${esc(datum(nu, { weekday: "long", day: "numeric", month: "long" }))}</h1></header>
      <div class="vakken">
        ${blok("Vandaag", `<ul class="dag">${punten(dagen[0]) || `<li class="leeg">${z("Niets gepland")}</li>`}${feest}</ul>${dagen[0].eten ? `<p class="eten"><small>${z("Eten")}</small>${esc(dagen[0].eten)}</p>` : ""}`)}
        ${blok("Klusjes", `<ul class="vinken">${klusjes.map((k) => vink("klusje", k.id, k.naam, wie(k.door ?? k.wie), k.klaar)).join("") || `<li class="leeg">${z("Alles is klaar")}</li>`}</ul>`)}
        ${blok("Boodschappen", `<form method="post" action="${PAD}/erbij" class="erbij"><input name="tekst" maxlength="500" required autocomplete="off" aria-label="${z("Wat heb je nodig")}" placeholder="${z("Bijvoorbeeld 2 melk, brood")}"><button>${z("Erbij")}</button></form><ul class="vinken">${boodschappen.slice(0, 40).map((b) => vink("boodschap", b.id, b.naam, b.aantal)).join("") || `<li class="leeg">${z("De lijst is leeg.")}</li>`}</ul>`)}
        ${blok("Straks", `<ul class="dag">${dagen.slice(1).map((d) => `<li class="kop">${esc(datum(d.dag, { weekday: "long" }))}${d.eten ? `<small>${esc(d.eten)}</small>` : ""}</li>${punten(d)}`).join("")}</ul>`)}
        ${briefjes(t, 4).map((b) => `<aside><p>${esc(b.tekst)}</p><small>${esc(b.van)}</small></aside>`).join("")}
      </div>`, "keuken", "/keuken.js");
  }

  app.get<{ Querystring: { code?: string } }>(PAD, stil, async (req, reply) => { const s = wieIsDit(req); return s ? scherm(req, reply, s) : koppel(reply, String(req.query.code ?? "").replace(/\D/g, "").slice(0, 8)); });
  app.post<{ Body: { code?: string } }>(`${PAD}/koppel`, stil, async (req, reply) => {
    checkRateLimit(`keukencode:${visitorKey(req.ip)}`, 10); checkRateLimit("keukencode", 100, 3600_000); eis();
    const code = String(req.body?.code ?? "").replace(/\D/g, "").slice(0, 8), s = onderdeelAan("thuis") ? db.prepare("SELECT * FROM keukenschermen WHERE code_hash=? AND code_tot>?").get(sha(code), Date.now()) as Scherm | undefined : undefined;
    if (!s) { strafpunt(req.ip, 1, `keuken|${code}`); return koppel(reply, "", true); }
    const waarde = crypto.randomBytes(32).toString("base64url");
    db.prepare("UPDATE keukenschermen SET code_hash=NULL, code_tot=NULL, sleutel_hash=?, laatst=? WHERE id=?").run(sha(waarde), Date.now(), s.id);
    schrijf(s.door, { soort: "keuken-bij", over: s.user_id }); koekje(reply, waarde); return reply.redirect(PAD, 303);
  });
  /** Afvinken en erbij zetten. SameSite=strict houdt andere sites buiten. */
  const doe = <T>(pad: string, wat: (t: Thuis, body: T, s: Scherm) => void) => app.post<{ Body: Record<string, string> }>(`${PAD}/${pad}`, stil, async (req, reply) => {
    const s = wieIsDit(req); if (!s) return reply.redirect(PAD, 303);
    const dicht = gezinDicht(); if (dicht) throw fout(503, dicht);
    wat(thuisVoor(s), (req.body ?? {}) as T, s); return reply.redirect(PAD, 303);
  });
  doe<{ id?: string }>("boodschap", (t, b) => { db.prepare("UPDATE boodschappen SET af=? WHERE id=? AND user_id=? AND af IS NULL").run(Date.now(), String(b.id), t.id); });
  doe<{ tekst?: string }>("erbij", (t, b) => { zetErbij(t.id, t.ik, String(b.tekst ?? "").slice(0, 500).split(/\n|,(?!\d)/).map(lees).filter((r) => sleutel(r.naam))); });
  // Een klusje telt voor wie aan de beurt is; een beloning wacht zoals altijd op een ouder.
  doe<{ id?: string }>("klusje", (t, b) => { const nu = dagVan(), k = klusjesOp(t, nu).find((x) => x.id === b.id); if (k && !k.klaar && !vanWie(k)) vinkKlusAf(t, k, k.wie ?? t.ik, false); });
}
