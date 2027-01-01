import type { FastifyInstance } from "fastify";
import { persoon, requireAuth } from "../auth.js";
import { list, object, string } from "../apiContract.js";
import { db, getSetting, setSetting } from "../db.js";
import { net } from "../health.js";
import { gmailConfig, isRunning, readStatus } from "../gmail/sync.js";
import { mijnPostvakken } from "../postvakken/toegang.js";
import { getUser, mailDomain, OWNER_ID } from "../users.js";
import { AANBIEDERS, aanbieder } from "./aanbieders.js";
import { bronnen, isBusy, lidKopieDicht, stand, wieVan } from "./kopie.js";
import { periodeVan } from "./periode.js";
import { mailOutOpen } from "./slot.js";
import { microsoftAppId } from "./microsoft.js";
import { zoekAanbieder } from "./zoekserver.js";

/**
 * Beginnen met mail: wat het startscherm van een lege inbox moet weten, en het verhuisplan per oud postvak.
 * Het ophalen zelf doen src/mail/kopie.ts en src/gmail; hier staat alleen wat je van plan bent en wat je hebt afgevinkt.
 */
const KEY = "mailstart_plannen";
/** Stappen die alleen jij kunt afvinken; de rest volgt uit hoe het ervoor staat. */
export const EIGEN_STAPPEN = ["doorsturen", "adressen", "klaar"] as const;
type Plannen = Record<string, string[]>;
const plannen = (): Plannen => { try { return JSON.parse(getSetting(KEY) ?? "{}") as Plannen; } catch { return {}; } };

/** Alles wat er van elders wordt opgehaald, ook de Gmail-koppeling, in dezelfde vorm. `voor` = alleen wat die persoon zelf ophaalt. */
export function sources(voor?: number) {
  const g = gmailConfig(), gs = readStatus(), plans = plannen();
  const own = (address: string) => { const d = address.split("@")[1]; return !AANBIEDERS.some((a) => a.domains.includes(d)); };
  const all = bronnen().filter((b) => voor === undefined || wieVan(b) === voor).map((b) => {
    const s = stand(b.id);
    return { id: b.id, provider: b.provider, address: b.address, on: b.on, once: !!b.once, finished: s.finished ?? null, days: b.days, since: b.since, periode: periodeVan(b), running: isBusy(b.id), imported: s.counts.imported, failed: s.counts.failed,
      progress: s.progress, error: s.error, complete: !!s.progress && s.progress.done >= s.progress.total };
  });
  if (g.mode !== "uit" && (voor === undefined || voor === OWNER_ID)) all.unshift({ id: "gmail", provider: "gmail", address: g.address, on: true, once: false, finished: null, days: g.scope.days, since: g.scope.since, periode: periodeVan(g.scope), running: isRunning(), imported: gs.counts.imported, failed: gs.counts.failed,
    progress: gs.initialSync, error: gs.error, complete: g.mode === "vangnet" || (!!gs.lastOk && (!gs.initialSync || gs.initialSync.done >= gs.initialSync.total)) });
  return all.map((s) => ({ ...s, name: aanbieder(s.provider)?.name.replace(/ \(.*/, "") ?? "", ownDomain: own(s.address), plan: plans[s.id] ?? null }));
}

/** Komt mail van buiten hier al aan? Alleen als het domein naar deze cloud wijst. */
let mxSeen: { domain: string; at: number; ok: boolean } | null = null;
async function mailIn(): Promise<boolean> {
  const domain = mailDomain();
  if (!domain) return false;
  if (mxSeen?.domain === domain && Date.now() - mxSeen.at < 60_000) return mxSeen.ok;
  const mx = await net.resolver.resolveMx(domain).catch(() => []);
  mxSeen = { domain, at: Date.now(), ok: mx.some((m) => m.exchange.replace(/\.$/, "").toLowerCase() === `mail.${domain}`) };
  return mxSeen.ok;
}

export function mailStartRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  /** Snel genoeg voor elke keer dat de inbox leeg is: geen DNS. */
  const magHalen = (me: number) => me === OWNER_ID || !lidKopieDicht();
  const view = (me: number) => {
    const owner = me === OWNER_ID, boxes = mijnPostvakken(me), halen = magHalen(me);
    return {
      address: getUser(me)?.address ?? "", domain: mailDomain(), owner,
      empty: !db.prepare(`SELECT 1 FROM messages WHERE user_id IN (${boxes.map(() => "?").join(",")}) LIMIT 1`).get(...boxes),
      ...(halen ? { /** Zo weet het scherm dat deze server een eigen periode begrijpt. */ eigenPeriode: true, sources: sources(me), gmailFree: owner && gmailConfig().mode === "uit", providers: AANBIEDERS.map(({ host: _h, ...a }) => a), microsoftReady: !!microsoftAppId() } : { sources: [] }),
    };
  };
  app.get("/api/mail-start", async (req) => view(persoon(req)));
  app.get("/api/mail-start/bereik", async () => ({ in: await mailIn(), out: mailOutOpen() }));

  app.post<{ Body: { address: string } }>("/api/mail-start/zoek", { schema: { body: object({ address: string(320) }, ["address"]) } }, async (req, reply) => {
    const me = persoon(req);
    if (!magHalen(me)) return reply.code(409).send({ error: lidKopieDicht() });
    const address = req.body.address.trim().toLowerCase();
    if (!/^[^@\s]+@([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(address)) return reply.code(400).send({ error: "Dat is geen geldig e-mailadres" });
    return zoekAanbieder(address);
  });

  /** Een verhuisplan beginnen of een stap afvinken; `done` = null haalt het plan weg. */
  const savePlan = (me: number, id: string, done: string[] | null) => {
    if (!magHalen(me)) throw Object.assign(new Error(lidKopieDicht() ?? "Dit kan nu niet"), { statusCode: 409 });
    const known = new Set(sources(me).map((s) => s.id));
    if (!known.has(id)) throw Object.assign(new Error("Dit postvak staat er niet meer"), { statusCode: 404 });
    // Plannen van weggehaalde postvakken ruimen we meteen op.
    const alle = new Set(sources().map((s) => s.id));
    const next = Object.fromEntries(Object.entries(plannen()).filter(([k]) => alle.has(k) && k !== id));
    if (done) next[id] = [...new Set(done)];
    setSetting(KEY, JSON.stringify(next));
    return view(me);
  };
  app.put<{ Params: { id: string }; Body: { done: string[] } }>("/api/mail-start/plan/:id", {
    schema: { body: object({ done: list({ type: "string", enum: [...EIGEN_STAPPEN] }, EIGEN_STAPPEN.length) }, ["done"]) },
  }, async (req) => savePlan(persoon(req), req.params.id, req.body.done));
  app.delete<{ Params: { id: string } }>("/api/mail-start/plan/:id", async (req) => savePlan(persoon(req), req.params.id, null));
}
