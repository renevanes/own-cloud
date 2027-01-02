/** De kluis zelf: de configuratie voor de schermen, je herstelsleutel nakijken, en de wachtwoorden die de console voor je maakte. */
import crypto from "node:crypto";
import { isSecretField } from "../../cluster/adapters.js";
import { bladOud, opPapier } from "../herstelsleutel.js";
import { heeftHulp } from "../hulp.js";
import { waar } from "../opruimen.js";
import { open } from "../opslot.js";
import { kort } from "../nakijken.js";
import type { AdminConfig } from "../vault.js";
import * as wachtwoorden from "../wachtwoorden.js";
import type { Kluis, Routes } from "./basis.js";

const mask = (v?: string) => (v ? "•".repeat(8) + v.slice(-4) : "");

/** smtps://naam:geheim@host:465, zonder het geheim. Via http://, want een oudere webweergave leest andere soorten adressen niet uit. */
function relay(url?: string) {
  if (!url) return null;
  try {
    const u = new URL(url.replace(/^smtps?:/, "http:"));
    return { host: u.hostname, port: Number(u.port || 80), user: decodeURIComponent(u.username), secure: url.startsWith("smtps:") };
  } catch { return null; }
}

/** De configuratie voor de schermen: zonder geheimen. */
function sanitized(c: AdminConfig) {
  if (c.console.techniek) return { techniek: true, cluster: c.cluster, domain: c.domain ?? null, alleenDienst: false, keyCheck: "ok", blad: null };
  return {
    cluster: c.cluster, domain: c.domain, mailFrom: c.appEnv?.MAIL_FROM, alertEmail: c.console.alertEmail ?? "",
    stores: c.stores.map((s) => ({ ...s, accessKey: s.accessKey ? mask(s.accessKey) : undefined, secretKey: s.secretKey ? "••••••••" : undefined })),
    providers: Object.fromEntries(Object.entries(c.providers).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([f, x]) => [f, isSecretField(v.type ?? k, f) ? mask(x) : x]))])),
    dns: c.dns.map((d) => ({ ...d, token: d.token ? mask(d.token) : undefined, ...(d.fields ? { fields: Object.fromEntries(Object.entries(d.fields).map(([f, x]) => [f, isSecretField(d.type, f) ? mask(x) : x])) } : {}) })),
    dnsMode: c.console.dnsMode ?? null,
    mailRelay: relay(c.console.mailRelay),
    spfExtra: c.console.spfExtra ?? "",
    policy: c.policy, preset: c.console.preset ?? null,
    domainMode: c.console.domainMode ?? "own",
    desec: c.console.desec ? { email: c.console.desec.email, at: c.console.desec.at } : null,
    quick: c.console.quick ?? null,
    dienst: c.console.dienst ? { url: c.console.dienst.url ?? null, invite: c.console.dienst.invite ?? null, email: c.console.dienst.email ?? null, loggedIn: !!c.console.dienst.token, orderId: c.console.dienst.orderId ?? null, bundle: c.console.dienst.bundle ?? null, mode: c.console.dienst.mode ?? null, applied: !!c.console.dienst.applied, alleenHulp: heeftHulp(c) } : null,
    maxUsers: c.console.maxUsers ?? 0,
    overstap: c.console.overstap ? { naar: c.console.overstap.naar, stap: c.console.overstap.stap } : null,
    alleenDienst: !!c.console.alleenDienst,
    keyCheck: c.console.keyConfirmed ? "ok" : c.console.keyCheckLater ? "later" : "open",
    blad: bladOud(c),
    /** Is er een back-up waar alleen jij oude dingen weg kunt halen? */
    opruimen: !!waar(c),
    /** Is er een back-up waar je cloud nog iets kan wissen, terwijl dat niet hoeft? */
    opslot: open(c).length > 0,
    /** Wanneer Beheer je back-ups nakeek, en of er iets mis was. */
    nagekeken: kort(c),
  };
}

export const keyGroups = (c: AdminConfig) => opPapier(c).match(/.{8}/g)!;
export const keyCheckCode = (c: AdminConfig) => crypto.createHash("sha256").update(opPapier(c)).digest("hex").slice(0, 6);
/** Een getypte groep: spaties weg, kleine letters, o → 0 en i/l → 1 (die komen in een sleutel niet voor). */
export const normGroup = (x: unknown) => String(x ?? "").replace(/\s/g, "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1");
/** Een willekeurige groep (1–8), anders dan `not`. */
function pickKeyGroup(not?: number) {
  let n: number;
  do n = crypto.randomInt(1, 9); while (n === not);
  return n;
}
/** De groep die we vragen; blijft hetzelfde (ook na herladen) tot de controle lukt of je teruggaat naar de sleutel. */
function keyAsk(k: Kluis) {
  const c = k.cfg();
  const a = c.console.keyAsk;
  if (typeof a === "number" && a >= 1 && a <= 8) return a;
  c.console.keyAsk = pickKeyGroup();
  k.save();
  return c.console.keyAsk;
}

export function sleutelRoutes(s: Routes, k: Kluis) {
  s.get("/api/config", async () => sanitized(k.cfg()));
  s.post<{ Body: { step: string } }>("/api/step", async (req) => { k.cfg().console.step = req.body.step; k.save(); return { ok: true }; });

  // ── Sleutel ──
  // Eerst de sleutel tonen (groups), dan zonder sleutel in beeld één groep vragen (ask, 1–8, door de server gekozen en bewaard).
  s.get("/api/key", async () => {
    const c = k.cfg();
    return { groups: keyGroups(c), check: keyCheckCode(c), confirmed: c.console.keyConfirmed, later: !c.console.keyConfirmed && !!c.console.keyCheckLater, ask: keyAsk(k) };
  });
  s.post<{ Body: { group?: number; value?: string; g3?: string; g7?: string } }>("/api/key/confirm", async (req, reply) => {
    const c = k.cfg(), b = req.body ?? {};
    const g = keyGroups(c);
    if (b.value === undefined && (b.g3 !== undefined || b.g7 !== undefined)) {
      // Oude vorm: groep 3 en 7.
      if (normGroup(b.g3) !== g[2] || normGroup(b.g7) !== g[6]) return reply.code(400).send({ error: "Dat klopt niet met je sleutel. Kijk nog eens naar groep 3 en 7." });
    } else {
      const ask = keyAsk(k);
      if (b.group !== undefined && Number(b.group) !== ask) return reply.code(409).send({ error: `Er wordt nu naar groep ${ask} gevraagd`, ask });
      if (normGroup(b.value) !== g[ask - 1]) return reply.code(400).send({ error: `Dat is niet groep ${ask}. Kijk nog eens op je herstelblad.`, ask });
    }
    c.console.keyConfirmed = true;
    delete c.console.keyCheckLater;
    delete c.console.keyAsk;
    k.save();
    return { ok: true };
  });
  // Terug naar de sleutel: daarna wordt een andere groep gevraagd.
  s.post("/api/key/new-group", async () => {
    const c = k.cfg();
    c.console.keyAsk = pickKeyGroup(keyAsk(k));
    k.save();
    return { ask: c.console.keyAsk };
  });
  // Later controleren: de stappen gaan door; het overzicht toont een herinnering.
  s.post("/api/key/later", async () => {
    const c = k.cfg();
    if (!c.console.keyConfirmed) c.console.keyCheckLater = true;
    k.save();
    return { ok: true, later: !c.console.keyConfirmed };
  });
  // ── Wachtwoorden (gemaakt door de console, bewaard in de kluis) ──
  s.get("/api/wachtwoorden", async () => wachtwoorden.lijst(k.cfg()));
  s.post<{ Body: { id?: string } }>("/api/wachtwoorden/toon", async (req, reply) => {
    try { return wachtwoorden.toon(k.cfg(), req.body?.id); } catch (e) { return reply.code(404).send({ error: (e as Error).message }); }
  });
  s.post<{ Body: { naam?: string; gebruiker?: string; wachtwoord?: string } }>("/api/wachtwoorden", async (req, reply) => {
    let r;
    try { r = wachtwoorden.bewaar(k.cfg(), req.body?.naam, req.body?.gebruiker, req.body?.wachtwoord); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    k.save();
    return r;
  });
  // De app geeft door dat je je inlogwachtwoord in je cloud wijzigde.
  s.post<{ Body: { wachtwoord?: string } }>("/api/wachtwoorden/inlog", async (req) => {
    const gewijzigd = wachtwoorden.zetInlog(k.cfg(), req.body?.wachtwoord);
    if (gewijzigd) k.save();
    return { gewijzigd };
  });
  s.post<{ Body: { id?: string } }>("/api/wachtwoorden/wissen", async (req, reply) => {
    let r;
    try { r = wachtwoorden.wis(k.cfg(), req.body?.id); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    k.save();
    return r;
  });
}
