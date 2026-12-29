/**
 * Onderhoud: wat je cloud zelf doet en wat hij eerst vraagt (keuze.ts), en onderhoud vanuit GitHub zonder wachtwoord (githubpas.ts).
 *
 * Losser zetten vraagt het wachtwoord van de eigenaar, strenger zetten niet. Vanuit GitHub kan alleen: kijken hoe de cloud ervoor staat,
 * bijwerken, vragen om een reserve te herstarten, te vervangen of een schone schijf te geven (ingreep.ts), en de uitslag melden van een back-uptest
 * die op een tijdelijke server liep (cluster/buitentest.ts). Dat pasje is nergens anders
 * geldig, dus mail, foto's, bestanden en instellingen blijven dicht. Alles houdt zich aan de keuze van de eigenaar.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { passwordHashOf, requireOwner, uid, verifyPassword } from "../auth.js";
import { magMeelezen } from "../centraallog/routes.js";
import { bewaarBuitentest, UITSLAG, type Buitenuitslag } from "../cluster/buitentest.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { neemtOver } from "../cluster/stemmers.js";
import { startNu } from "../cluster/updates.js";
import { visitorKey } from "../net.js";
import { openBinnen } from "../platform/binnen.js";
import { schrijf } from "../rollen/logboek.js";
import { secondFactor } from "../security/account.js";
import { wieVraagt } from "../security/onderhoud.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { OWNER_ID } from "../users.js";
import { keurPasje, type Repo } from "./githubpas.js";
import { GRENS_STANDAARD, GRENZEN, grenzen, zetGrens, type Grens } from "./grenzen.js";
import { herkomst, onthoudKeuzes } from "./herkomst.js";
import { VANUIT_GITHUB, opVerzoek } from "./ingreep.js";
import { ACTIES, NA, STANDEN, WIJZEN, antwoord, bewaar, gekozen, keuze, klaar, mag, nieuweKeuzes, stand, standaard, uitProfiel, streng, vragen, wachttijd, type ActieId, type Stand, type Wijze } from "./keuze.js";
import { vraagBijwerken } from "./vraag.js";

export const GITHUB_ROUTE = "/api/onderhoud/github";
const GITHUB = "onderhoud_github", LAATST = "onderhoud_github_laatst", KIJKEN = ["status", "bijwerken"] as const;
const fout = (statusCode: number, tekst: string, erbij = {}) => Object.assign(new Error(tekst), { statusCode, ...erbij });
const json = <T>(s: string | undefined): T | null => { try { return s ? JSON.parse(s) as T : null; } catch { return null; } };
const repo = (svc: ClusterService) => json<Repo>(svc.getSetting(GITHUB));

/** Een dag, zoals bij het aanzetten van de reserve: zo krijgt herstellen eerst de kans. */
const VERVANG = 1440;
const alleGrenzen = (svc: ClusterService) => ({ ...grenzen(svc), vervang: svc.policy().autoReplaceAfterMin });
const grensStandaard = (svc: ClusterService) => ({ ...GRENS_STANDAARD, vervang: VERVANG });
/** De keuzes zoals het scherm ze noemt, voor wie wat koos. */
function alsKeuzes(svc: ClusterService): Record<string, unknown> {
  return { "onderhoud.stand": stand(svc), ...Object.fromEntries((Object.keys(ACTIES) as ActieId[]).map((a) => { const k = keuze(svc, a); return [`onderhoud.${a}`, `${k.wijze} ${k.na}`]; })),
    ...Object.fromEntries(Object.entries(alleGrenzen(svc)).map(([k, n]) => [`grens.${k}`, n])) };
}
function standaardKeuzes(svc: ClusterService): Record<string, unknown> {
  return { "onderhoud.stand": uitProfiel(svc), ...Object.fromEntries((Object.keys(ACTIES) as ActieId[]).map((a) => { const k = standaard(stand(svc), a); return [`onderhoud.${a}`, `${k.wijze} ${k.na}`]; })),
    ...Object.fromEntries(Object.entries(grensStandaard(svc)).map(([k, n]) => [`grens.${k}`, n])) };
}

function toon(svc: ClusterService) {
  const r = repo(svc), servers = svc.nodes("status = 'ready'"), data = servers.filter((n) => n.kind === "data").length;
  return {
    cluster: true, stand: stand(svc), gekozen: !!gekozen(svc), uitProfiel: uitProfiel(svc), standaard: standaardKeuzes(svc), herkomst: herkomst(svc), grenzen: alleGrenzen(svc), reserve: data > 1, overname: neemtOver(servers) || !!(svc.raft.stemtTelefoon || svc.raft.stemtOpslag),
    acties: (Object.keys(ACTIES) as ActieId[]).map((id) => ({ id, ...keuze(svc, id) })),
    vragen: vragen(svc).filter((v) => !v.antwoord).map((v) => ({ id: v.id, titel: v.titel, tekst: v.tekst, sinds: v.sinds, ...(wachttijd(svc, v) ? { vanzelf: v.sinds + wachttijd(svc, v) * 3600_000 } : {}) })),
    github: r && { repo: r.repo, laatst: json<{ at: number; actie: string }>(svc.getSetting(LAATST)) },
  };
}

export function onderhoudRoutes(app: FastifyInstance) {
  const kern = () => { const s = clusterService(); if (!s?.db) throw fout(400, "Deze cloud draait op één losse server. Onderhoud regel je daar zelf."); return s; };

  app.get("/api/onderhoud", { preHandler: requireOwner }, async () => (clusterService()?.db ? toon(kern()) : { cluster: false }));

  app.post<{ Body: { stand?: Stand; actie?: ActieId; wijze?: Wijze; na?: number; github?: Repo | null; grenzen?: Partial<Record<Grens, number>>; reden?: string; password?: string; code?: string } }>("/api/onderhoud", {
    preHandler: requireOwner,
    schema: { body: object({ stand: { type: "string", enum: STANDEN }, actie: { type: "string", enum: Object.keys(ACTIES) }, wijze: { type: "string", enum: WIJZEN }, na: { type: "integer", enum: NA }, reden: string(200),
      grenzen: object(Object.fromEntries(Object.entries(GRENZEN).map(([k, n]) => [k, { type: "integer", enum: [...n] }]))),
      github: { type: ["object", "null"], additionalProperties: false, required: ["repo", "id"], properties: { repo: { type: "string", pattern: "^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$" }, id: { type: "string", pattern: "^[0-9]{1,20}$" } } }, password: string(1024), code: string(100) }) },
  }, async (req) => {
    const svc = kern(), b = req.body, nieuw = nieuweKeuzes(svc, b), was = alsKeuzes(svc);
    const losser = (Object.keys(ACTIES) as ActieId[]).some((a) => streng(nieuw[a]) < streng(keuze(svc, a)));
    if (losser || b.github) {
      if (!b.password) throw fout(403, "Vul je wachtwoord in. Je cloud mag hierna meer zonder het jou te vragen.");
      checkRateLimit(`security:${OWNER_ID}`);
      const hash = passwordHashOf(OWNER_ID);
      if (!hash || !verifyPassword(b.password, hash) || !secondFactor(OWNER_ID, b.code ?? "")) throw fout(403, "Controleer je wachtwoord en tweede inlogcode");
    }
    if (b.stand || (b.actie && b.wijze)) { bewaar(svc, b, nieuw); schrijf(uid(req), { soort: "onderhoud", detail: "keuze" }); }
    for (const [k, n] of Object.entries(b.grenzen ?? {})) zetGrens(svc, k as Grens, n);
    onthoudKeuzes(svc, was, alsKeuzes(svc), standaardKeuzes(svc), { door: wieVraagt(req.sessionId), reden: b.reden }, b.stand ? Object.keys(ACTIES).map((a) => `onderhoud.${a}`) : []);
    if (b.github !== undefined) {
      svc.setSettingRaw(GITHUB, b.github ? JSON.stringify({ repo: b.github.repo, id: b.github.id }) : "");
      schrijf(uid(req), { soort: "onderhoud", detail: b.github ? "github-aan" : "github-uit" });
    }
    return toon(svc);
  });

  app.post<{ Body: { id: string; ja: boolean } }>("/api/onderhoud/antwoord", { preHandler: requireOwner, schema: { body: object({ id: string(200), ja: { type: "boolean" } }, ["id", "ja"]) } }, async (req) => {
    const svc = kern(), v = antwoord(svc, req.body.id, req.body.ja);
    if (!v) throw fout(404, "Deze vraag is al beantwoord of speelt niet meer");
    schrijf(uid(req), { soort: "onderhoud", detail: req.body.ja ? "ja" : "nee" });
    // Bijwerken begint meteen; de rest pakt je cloud binnen een paar seconden zelf op.
    if (v.actie === "bijwerken" && req.body.ja) { await startNu(svc); klaar(svc, v.id); }
    return toon(svc);
  });

  /** Geen sessie: alleen het pasje, en alleen voor deze handelingen. Zegt niet waarom iets geweigerd wordt; dat staat in het logboek van de server. */
  app.post<{ Body: { actie: (typeof KIJKEN)[number] | (typeof VANUIT_GITHUB)[number] | "uitslag"; uitslag?: Buitenuitslag } }>(GITHUB_ROUTE, { bodyLimit: 1024, schema: { body: object({ actie: { type: "string", enum: [...KIJKEN, ...VANUIT_GITHUB, "uitslag"] }, uitslag: UITSLAG }, ["actie"]) } }, async (req, reply) => {
    checkRateLimit(`githubpas:${visitorKey(req.ip)}`, 200);
    const svc = clusterService(), mee = svc?.db ? repo(svc) : null;
    const waarom = !svc || !mee || !svc.cfg.domain ? "staat uit" : await keurPasje(req.headers["x-eigen-pasje"], { mag: mee, domein: svc.cfg.domain });
    if (waarom) { console.warn(`onderhoud vanuit GitHub geweigerd: ${waarom}`); return reply.code(403).send({ error: "Geen toegang" }); }
    const s = svc!, { actie } = req.body, was = json<{ at: number; actie: string }>(s.getSetting(LAATST));
    if (!was || was.actie !== actie || Date.now() - was.at > 60_000) s.setSettingRaw(LAATST, JSON.stringify({ at: Date.now(), actie }));
    if (actie === "bijwerken") {
      s.event("onderhoud", "Vanuit GitHub is gevraagd om bij te werken");
      return { ok: true, ...(await startNu(s, (versie) => mag(s, "bijwerken", vraagBijwerken(versie)))) };
    }
    if (actie === "uitslag") {
      const niet = req.body.uitslag ? bewaarBuitentest(s, req.body.uitslag, mee!.repo) : "de uitslag ontbreekt";
      return niet ? reply.code(400).send({ error: `Deze uitslag kan niet worden bewaard: ${niet}` }) : { ok: true };
    }
    if (actie !== "status") {
      s.event("onderhoud", `Vanuit GitHub is gevraagd om onderhoud: ${actie}`);
      return { ok: true, ...(await opVerzoek(s, actie)) };
    }
    // Deze vaste schermen van de eigenaar, en niets anders.
    const b = openBinnen(OWNER_ID), lees = async (url: string) => { const r = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${b.token}` } }); return r.statusCode === 200 ? r.json() : null; };
    try {
      const [cluster, gezondheid, bewaking, opslag, logboek] = [await lees("/api/cluster/status"), await lees("/api/health?fresh=1"), await lees("/api/bewaking"), await lees("/api/opslag"), magMeelezen() ? await lees("/api/centraallog?aantal=150") : null];
      const backuptests = { ...(await lees("/api/backuptests")), ramp: await lees("/api/backuptests/oefening"), overstap: await lees("/api/backuptests/overstap") };
      return { cluster, gezondheid, bewaking, logboek, backuptests, opslag: opslag && { delen: opslag.delen, schijf: opslag.schijf } };
    } finally { b.dicht(); }
  });
}
