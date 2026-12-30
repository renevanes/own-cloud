/**
 * Nalopen wie erbij kan (ISO 27001, 5.18 en 8.2). Eens in de zoveel tijd zegt de eigenaar van elke persoon, gast, link, sleutel en koppeling: klopt nog, of
 * moet weg. Wat er toen was en wat hij zei blijft bewaard, met een controlegetal. Dat is wat een auditor wil zien.
 *
 * Hier wordt niets ingetrokken. Dat gebeurt op het scherm waar het hoort (`naar`), zodat er maar één plek is die dat kan. Wat weg moest en er nog is, blijft een taak.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { list, object, string } from "../apiContract.js";
import { requireOwner, uid } from "../auth.js";
import { db } from "../db.js";
import { rolEnMeer } from "../rechten/lijst.js";
import { overzicht } from "../rollen/toegang.js";
import { heeftTweedeStap } from "../security/eisen.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { getUser, OWNER_ID } from "../users.js";
import { DAG, eis, fout, type T } from "./basis.js";
import { houdTot, schrijfOp } from "./gedaan.js";
import { verklaar, verklaringen } from "./stand.js";
import { datumIn } from "./voorstellen.js";

export interface Ding { id: string; naam: string; detail: string; /** Hier zou ik eerst naar kijken. */ let: string | null; naar: string; /** De eigenaar zelf: die kan niet weg. */ vast?: true }
export interface Groep { id: string; naam: string; dingen: Ding[] }
const WAT: Record<string, string> = { calendar: "Een agenda", album: "Een album", file: "Een bestand of map", tasklist: "Een takenlijst", note: "Een notitie", addressbook: "Een adresboek", wiki: "Een ruimte in de wiki", ontvangen: "Een map om iets in te zetten", boeken: "Een boekingspagina", vragen: "Een vragenlijst", bestellen: "Een bestelformulier", melden: "Een formulier om iets te melden", klantpagina: "Een klantpagina", tekenen: "Een document om te tekenen", keuken: "Een keukenscherm", nabestaande: "Toegang voor een nabestaande" };

/** Alles waarmee iemand of iets in deze cloud kan. `t` vertaalt wat van ons is, namen blijven zoals ze zijn. */
export function wieErbijKan(t: T, taal: string, nu = Date.now()): Groep[] {
  const o = overzicht(nu), laatst = new Map(db.prepare("SELECT u.id, MAX(u.created, COALESCE((SELECT MAX(last_used) FROM auth_sessions s WHERE s.user_id = u.id), 0)) FROM users u").raw().all() as [number, number][]);
  const zin = (...l: (string | false | 0 | null | undefined)[]) => l.filter(Boolean).join(" "), tot = (n: number | null | undefined) => (n ? t(`Tot en met ${datumIn(taal, n)}.`) : t("Zonder einddatum."));
  const mensen = o.mensen.map((m): Ding => {
    const mag = rolEnMeer(m.id, t, nu), l = laatst.get(m.id) ?? 0, stil = m.status === "active" && l < nu - 90 * DAG, stap = heeftTweedeStap(m.id);
    return { id: `mens:${m.id}`, naam: m.naam, naar: "gebruikers", ...(m.eigenaar && { vast: true }), let: stil ? t("Al 90 dagen niet gebruikt.") : m.status === "active" && !stap ? t("Geen tweede inlogstap.") : null,
      detail: zin(`${mag.rol}.`, mag.ook.length > 0 && t(`Mag ook: ${mag.ook.join(", ")}.`), m.status === "disabled" && t("Uitgeschakeld."), m.status === "invited" && t("Uitgenodigd."), m.postvakken.length > 0 && t(`Ook in postvak ${m.postvakken.join(", ")}.`), m.groepen.length > 0 && t(`In groep ${m.groepen.join(", ")}.`)) };
  });
  return [
    { id: "mensen", naam: "Mensen", dingen: mensen },
    { id: "gasten", naam: "Gasten van buiten", dingen: [...o.gasten.map((g): Ding => ({ id: `gast:${g.id}`, naam: g.naam, naar: "gasten", let: g.verlopen ? t("De einddatum is voorbij.") : g.tot ? null : t("Zonder einddatum."), detail: zin(g.email, t(`Uitgenodigd door ${g.door}.`), g.tot && tot(g.tot)) })),
      ...o.clouds.filter((c) => !c.gestopt).map((c): Ding => ({ id: `cloud:${c.id}`, naam: c.naam, naar: "toegang", let: null, detail: zin(t(`In een andere cloud, ${c.host}.`), t(`Bekend bij ${c.van}.`)) }))] },
    { id: "delen", naam: "Gedeeld met een ander", dingen: [...o.delen.map((d): Ding => ({ id: `delen:${d.id}`, naam: t(WAT[d.soort] ?? "Iets anders"), naar: "toegang", let: null, detail: zin(t(`Van ${d.van}, met ${d.met}.`), d.wijzigen && t("Mag ook wijzigen."), d.tot && tot(d.tot)) })),
      ...o.namens.map((n): Ding => ({ id: `namens:${n.id}`, naam: t("Namens een ander werken"), naar: "toegang", let: null, detail: t(`${n.met} werkt voor ${n.van}.`) }))] },
    { id: "links", naam: "Links naar buiten", dingen: o.links.map((l): Ding => ({ id: `link:${l.soort}:${l.id}`, naam: t(WAT[l.soort] ?? "Iets anders"), naar: "toegang", let: null, detail: zin(t(`Van ${l.van}.`), tot(l.tot)) })) },
    { id: "programmas", naam: "Programma's en diensten", dingen: [
      ...o.sleutels.map((s): Ding => ({ id: `sleutel:${s.id}`, naam: s.naam, naar: "toegang", let: s.tot ? null : t("Zonder einddatum."), detail: zin(t(`Een sleutel van ${s.van}.`), s.tot && tot(s.tot)) })),
      ...o.koppelingen.map((k): Ding => ({ id: `koppeling:${k.id}`, naam: k.naam, naar: "toegang", let: k.werkt ? null : t("Werkt niet meer."), detail: t(`Een koppeling van ${k.van}.`) })),
      ...o.apps.map((a): Ding => ({ id: `app:${a.id}`, naam: a.naam, naar: "toegang", let: null, detail: t(`Een app van ${a.van}.`) })),
      ...o.programmas.map((p): Ding => ({ id: `programma:${p.id}`, naam: p.naam, naar: "inloggen", let: null, detail: t("Mensen loggen hier in met hun account van deze cloud.") }))] },
  ].filter((g) => g.dingen.length).map((g) => ({ ...g, naam: t(g.naam) }));
}

interface Inhoud { goed: Omit<Ding, "let" | "naar">[]; weg: Omit<Ding, "let" | "naar">[]; notitie: string }
export interface Ronde extends Inhoud { id: string; at: number; naam: string; klopt: boolean }
const som = (at: number, inhoud: string) => crypto.createHash("sha256").update(`${at}\n${inhoud}`).digest("hex");
/** Nieuw naar oud. */
export const rondes = (aantal = 50): Ronde[] => (db.prepare("SELECT id, at, naam, inhoud, som FROM compliance_nagelopen ORDER BY at DESC, id LIMIT ?").all(aantal) as { id: string; at: number; naam: string; inhoud: string; som: string }[]).map((r) => ({ id: r.id, at: r.at, naam: r.naam, klopt: som(r.at, r.inhoud) === r.som, ...JSON.parse(r.inhoud) as Inhoud }));
/** Wat bij de laatste keer weg moest en er nu nog is. */
export function nogWeg(t: T, taal: string, nu = Date.now()): Ding[] {
  const l = rondes(1)[0]; if (!l?.weg.length) return [];
  const weg = new Set(l.weg.map((x) => x.id)); return wieErbijKan(t, taal, nu).flatMap((g) => g.dingen).filter((d) => weg.has(d.id));
}
export const ruimRondesOp = (nu: number) => void db.prepare("DELETE FROM compliance_nagelopen WHERE at < ?").run(houdTot(nu));

export function nalopenRoutes(app: FastifyInstance) {
  app.get("/api/compliance/toegang", async (req) => {
    const taal = taalVan(req), t: T = (s) => vertaalBericht(taal, s, { los: true }), v = verklaringen(Date.now()).get("rechten");
    return { beheer: uid(req) === OWNER_ID, groepen: wieErbijKan(t, taal), maanden: v?.maanden ?? 6, eerder: rondes(20).map((r) => ({ at: r.at, naam: r.naam, goed: r.goed.length, weg: r.weg.map((x) => x.naam), notitie: r.notitie, klopt: r.klopt })), nogWeg: nogWeg(t, taal).map((d) => d.id) };
  });
  app.post<{ Body: { goed: string[]; weg: string[]; notitie?: string } }>("/api/compliance/toegang", { preHandler: requireOwner, schema: { body: object({ goed: list(string(120), 5000), weg: list(string(120), 5000), notitie: string(2000) }, ["goed", "weg"]) } }, async (req) => {
    eis(); const taal = taalVan(req), t: T = (s) => vertaalBericht(taal, s, { los: true }), nu = Date.now(), alles = wieErbijKan(t, taal, nu).flatMap((g) => g.dingen), goed = new Set(req.body.goed), weg = new Set(req.body.weg.filter((id) => !alles.some((d) => d.vast && d.id === id))), kaal = ({ id, naam, detail }: Ding) => ({ id, naam, detail });
    // Alles wat er nu is moet beoordeeld zijn. Kwam er intussen iets bij, dan zag de eigenaar dat niet.
    if (alles.some((d) => !goed.has(d.id) && !weg.has(d.id))) throw fout(409, "Er kwam intussen iets bij. Kijk de lijst opnieuw na.");
    const inhoud = JSON.stringify({ goed: alles.filter((d) => !weg.has(d.id)).map(kaal), weg: alles.filter((d) => weg.has(d.id)).map(kaal), notitie: (req.body.notitie ?? "").trim() } satisfies Inhoud), n = weg.size ? alles.filter((d) => weg.has(d.id)).length : 0;
    db.transaction(() => {
      db.prepare("INSERT INTO compliance_nagelopen (id, at, door, naam, inhoud, som) VALUES (?,?,?,?,?,?)").run(crypto.randomUUID(), nu, uid(req), getUser(uid(req))?.name ?? "", inhoud, som(nu, inhoud));
      const oud = verklaringen(nu).get("rechten"), tekst = [t(`Op ${datumIn(taal, nu)} is nagelopen wie erbij kan.`), t(alles.length === 1 ? "Er was één regel om na te kijken." : `Er waren ${alles.length} regels om na te kijken.`), n ? t(n === 1 ? "Eén daarvan moest weg." : `${n} daarvan moesten weg.`) : t("Alles klopte nog.")].join(" ");
      verklaar("rechten", { stand: "gedaan", tekst: tekst.replace(/[[\]]/g, ""), maanden: oud?.maanden ?? 6 }, uid(req), nu);
      schrijfOp("jij", "Nagelopen wie erbij kan", `${alles.length}`, uid(req), nu);
    })();
    return { weg: alles.filter((d) => weg.has(d.id)) };
  });
}
