/**
 * Kosten en budgetten in de app: wat de cloud per maand kost, wat elke gebruiker daarvan veroorzaakt, en een waarschuwing
 * vóór een budget op is. De cijfers komen van het cluster (kostenBron, gevuld door src/cluster/service.ts); hier komen de
 * vaste kosten van de eigenaar erbij (bijvoorbeeld het domein) en de verdeling over de gebruikers.
 *
 * Alles staat in settings, zodat er geen nieuwe tabel nodig is en oudere servers het gewoon doorgeven:
 *   cost_budget        budget per maand uit de app ("" = geen); ontbreekt het, dan geldt budget_month van de beheerconsole
 *   cost_budget:<id>   budget per maand van één gebruiker
 *   cost_items         vaste kosten [{ naam, bedrag, per: "maand" | "jaar" }]
 *   cost_show_users    "1": gebruikers zien hun eigen deel en krijgen er een bericht over
 *   cost_history       per maand { total, spent, users } (KEEP_MONTHS maanden)
 *   cost_notified      welke waarschuwingen deze maand al verstuurd zijn
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "./auth.js";
import { integer, list, object, string } from "./apiContract.js";
import { euro, parseBudget, r2, type ProviderCost } from "./cluster/costs.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import type { Check } from "./health.js";
import { OWNER_ID, getUser, listUsers, storageUsage } from "./users.js";

/** Een aanbieder met wat het account daar echt verbruikte en het tegoed (null = laat de aanbieder niet zien). */
export type Aanbieder = ProviderCost & { spent: number | null; balance: number | null };
export interface Stand { providers: Aanbieder[]; total: number; complete: boolean; sleeping: boolean; at: number }

/** Koppeling naar het cluster (alleen gezet in clustermodus). */
export const kostenBron: {
  /** De laatste stand; `vers`: nu opnieuw ophalen. null = nog niet bekend. */
  stand?: (vers: boolean) => Promise<Stand | null>;
  /** Wat er in een afgelopen maand echt verbruikt is, of null. */
  verbruik?: (maand: string) => Promise<number | null>;
} = {};

export const BIJNA = 0.8, KEEP_MONTHS = 24, MAX_ITEMS = 30;
const DAGEN_LET_OP = 14, DAGEN_BIJNA_OP = 4;

export interface Post { naam: string; bedrag: number; per: "maand" | "jaar" }
interface Maand { total: number; spent: number | null; users: Record<string, number>; klaar?: boolean }

function json<T>(key: string, leeg: T): T {
  try { return (JSON.parse(getSetting(key) ?? "null") as T) ?? leeg; } catch { return leeg; }
}
export const maandVan = (ts: number) => new Date(ts).toISOString().slice(0, 7);
export const posten = () => json<Post[]>("cost_items", []);
const perMaand = (p: Post) => (p.per === "jaar" ? p.bedrag / 12 : p.bedrag);
export const totaalBudget = () => parseBudget(getSetting("cost_budget") ?? getSetting("budget_month") ?? "");
export const eigenBudget = (id: number) => parseBudget(getSetting(`cost_budget:${id}`) ?? "");
const gebruikersZien = () => getSetting("cost_show_users") === "1";

export type Niveau = "geen" | "ok" | "bijna" | "over";
export function niveau(bedrag: number, budget: number | null): Niveau {
  if (budget === null) return "geen";
  return bedrag > budget ? "over" : bedrag >= budget * BIJNA ? "bijna" : "ok";
}

/**
 * De kosten verdelen. Servers en vaste kosten gelijk over iedereen die de cloud gebruikt, opslag naar wat ieder bewaart
 * (bewaart nog niemand iets, dan ook gelijk). De som is altijd het totaal, op afronden na.
 */
export function verdeel(vast: number, opslag: number, users: { id: number; bytes: number }[]): Map<number, { vast: number; opslag: number; totaal: number }> {
  const bytes = users.reduce((a, u) => a + u.bytes, 0);
  return new Map(users.map((u) => {
    const v = vast / users.length, o = opslag * (bytes ? u.bytes / bytes : 1 / users.length);
    return [u.id, { vast: r2(v), opslag: r2(o), totaal: r2(v + o) }];
  }));
}

/** Dagen dat het tegoed nog genoeg is bij de geschatte kosten van die aanbieder, of null. */
export function dagenTegoed(p: { balance: number | null; total: number }): number | null {
  if (p.balance === null || !(p.total > 0)) return null;
  return Math.max(0, Math.floor(p.balance / (p.total / 30)));
}

/** Alles bij elkaar; zonder cluster alleen de vaste kosten. */
export function overzicht(stand: Stand | null) {
  const items = posten(), vast = r2(items.reduce((a, p) => a + perMaand(p), 0));
  const providers = stand?.providers ?? [];
  const geschat = r2((stand?.total ?? 0) + vast);
  const bekend = providers.filter((p) => p.spent !== null);
  const verbruikt = bekend.length ? r2(bekend.reduce((a, p) => a + p.spent!, 0)) : null;
  // Is er deze maand al meer verbruikt dan een hele maand hoort te kosten, dan telt dat.
  const bedrag = Math.max(geschat, r2((verbruikt ?? 0) + vast));
  const budget = totaalBudget();
  const usage = storageUsage();
  const users = listUsers().filter((u) => u.owner || u.status === "active").map((u) => ({ id: u.id, name: u.name, owner: u.owner, bytes: usage.get(u.id)?.total ?? 0 }));
  const opslag = providers.reduce((a, p) => a + (p.storage ?? 0), 0);
  const deel = verdeel(bedrag - opslag, opslag, users);
  return {
    maand: maandVan(Date.now()), bedrag, geschat, verbruikt, vast, compleet: stand?.complete ?? true, slaapt: stand?.sleeping ?? false, gemeten: stand?.at ?? null,
    budget, niveau: niveau(bedrag, budget),
    aanbieders: providers.map((p) => ({ id: p.id, naam: p.name, servers: p.servers, opslag: p.storage, bytes: p.bytes, bedrag: p.total, verbruikt: p.spent, tegoed: p.balance, dagen: dagenTegoed(p) })),
    posten: items,
    gebruikers: users.map((u) => { const d = deel.get(u.id)!, b = eigenBudget(u.id); return { ...u, ...d, budget: b, niveau: niveau(d.totaal, b) }; }),
  };
}
export type Overzicht = ReturnType<typeof overzicht>;

/** De controles in Gezondheid. "Bijna" heeft een eigen naam, zodat over het budget gaan opnieuw een melding geeft. */
export function kostenControles(o: Overzicht): Check[] {
  const out: Check[] = [];
  const add = (id: string, title: string, status: Check["status"], detail: string) => out.push({ id, group: "Kosten", title, status, detail });
  const deels = o.compleet ? "" : " Van een deel is de prijs onbekend; dat telt niet mee.";
  if (o.budget !== null) {
    const stand = `${euro(o.bedrag)} per maand; je budget is ${euro(o.budget)}.`;
    add("costs", "Kosten binnen je budget", o.niveau === "over" ? "warn" : "ok", `${o.niveau === "over" ? "Boven je budget: " : ""}${stand}${deels}`);
    if (o.niveau === "bijna") add("costs.near", "Je budget is bijna op", "warn", `${stand}${deels}`);
  }
  for (const a of o.aanbieders) {
    if (a.dagen === null) continue;
    add(`credit.${a.id}`, `Tegoed bij ${a.naam}`, a.dagen < DAGEN_BIJNA_OP ? "fail" : a.dagen < DAGEN_LET_OP ? "warn" : "ok",
      `Nog ${euro(a.tegoed!)}, genoeg voor ongeveer ${a.dagen} ${a.dagen === 1 ? "dag" : "dagen"}.${a.dagen < DAGEN_LET_OP ? ` Vul het op tijd aan: is het op, dan zet ${a.naam} je servers uit.` : ""}`);
  }
  const te = o.gebruikers.filter((u) => u.niveau === "over");
  if (o.gebruikers.some((u) => u.budget !== null)) {
    add("costs.users", "Gebruikers binnen hun budget", te.length ? "warn" : "ok", te.length ? te.map((u) => `${u.name}: ${euro(u.totaal)} per maand, budget ${euro(u.budget!)}`).join("; ") : "Iedereen blijft binnen het budget");
  }
  return out;
}

/** Bericht in iemands eigen postvak. Gaat nooit naar buiten. */
async function bericht(userId: number, onderwerp: string, tekst: string) {
  const { compose } = await import("./mail/send.js"), { storeRawMessage } = await import("./mail/store.js");
  const { notifyNewMail } = await import("./push.js"), { mailEvents } = await import("./mail/events.js");
  const user = getUser(userId);
  if (!user?.address) return;
  const raw = await compose({ to: [user.address], subject: onderwerp, text: tekst } as never, `"Eigen Cloud" <kosten@${user.address.split("@")[1] ?? config.hostname}>`);
  if (await storeRawMessage(raw, { folder: "inbox", userId, inbound: true })) { notifyNewMail([userId]); mailEvents.emit("new", [userId]); }
}

let bewaard = 0;
/** Alleen voor tests: meteen weer bewaren. */
export function vergeetBewaard() { bewaard = 0; }

/** Op de leider, elk kwartier: de maand bijhouden en waarschuwen. Elke waarschuwing hooguit één keer per maand. */
export async function kostenRonde(stand: Stand | null, now = Date.now()) {
  const o = overzicht(stand), maand = maandVan(now);
  const hist = json<Record<string, Maand>>("cost_history", {});
  if (!hist[maand] || now - bewaard > 6 * 3600e3) {
    hist[maand] = { total: o.bedrag, spent: o.verbruikt, users: Object.fromEntries(o.gebruikers.map((u) => [u.id, u.totaal])) };
    // De vorige maand is voorbij: nu is bekend wat er echt verbruikt is.
    const vorige = Object.keys(hist).filter((m) => m < maand && !hist[m].klaar).sort().pop();
    if (vorige && kostenBron.verbruik) {
      const echt = await kostenBron.verbruik(vorige).catch(() => null);
      if (echt !== null) hist[vorige] = { ...hist[vorige], spent: echt, klaar: true };
    }
    for (const m of Object.keys(hist).sort().slice(0, -KEEP_MONTHS)) delete hist[m];
    setSetting("cost_history", JSON.stringify(hist));
    bewaard = now;
  }

  const oud = json<{ maand?: string; al?: string[] }>("cost_notified", {}), al = new Set(oud.maand === maand ? oud.al : []), nieuw: [string, number, string, string][] = [];
  const wat = (key: string, id: number, onderwerp: string, tekst: string) => { if (!al.has(key)) nieuw.push([key, id, onderwerp, tekst]); };
  const waar = "\n\nJe ziet alles bij Meer, Kosten.\n";
  if (o.niveau === "over") wat("totaal:over", OWNER_ID, "Je cloud komt boven je budget", `Je cloud kost deze maand ongeveer ${euro(o.bedrag)}. Je budget is ${euro(o.budget!)}.${waar}`);
  else if (o.niveau === "bijna") wat("totaal:bijna", OWNER_ID, "Je budget is bijna op", `Je cloud kost deze maand ongeveer ${euro(o.bedrag)}. Je budget is ${euro(o.budget!)}.${waar}`);
  for (const a of o.aanbieders) {
    if (a.dagen === null || a.dagen >= DAGEN_LET_OP) continue;
    wat(`tegoed:${a.id}:${a.dagen < DAGEN_BIJNA_OP ? "op" : "laag"}`, OWNER_ID, `Vul je tegoed bij ${a.naam} aan`,
      `Je tegoed bij ${a.naam} is nog ${euro(a.tegoed!)}. Dat is genoeg voor ongeveer ${a.dagen} ${a.dagen === 1 ? "dag" : "dagen"}. Is het op, dan zet ${a.naam} je servers uit.${waar}`);
  }
  for (const u of o.gebruikers) {
    if (u.niveau !== "over" && u.niveau !== "bijna") continue;
    const over = u.niveau === "over", bedragen = `${euro(u.totaal)} per maand, en het budget is ${euro(u.budget!)}`;
    if (!u.owner && gebruikersZien()) wat(`${u.id}:${u.niveau}`, u.id, over ? "Je komt boven je budget" : "Je budget is bijna op", `Jouw deel van de cloud kost ongeveer ${bedragen}. Minder bewaren maakt het lager.${waar}`);
    if (over) wat(`eigenaar:${u.id}`, OWNER_ID, u.owner ? "Jouw eigen deel komt boven het budget" : `${u.name} komt boven het budget`, `${u.owner ? "Jouw deel" : `Het deel van ${u.name}`} kost ongeveer ${bedragen}.${waar}`);
  }
  if (!nieuw.length) return;
  for (const [key, id, onderwerp, tekst] of nieuw) {
    try { await bericht(id, onderwerp, tekst); al.add(key); } catch (e) { console.error("kosten:", (e as Error).message); }
  }
  setSetting("cost_notified", JSON.stringify({ maand, al: [...al] }));
}

const nullableBedrag = { type: ["number", "null"], minimum: 0, maximum: 100_000 };

export function kostenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const stand = async (vers = false) => (await kostenBron.stand?.(vers)) ?? null;
  const geschiedenis = () => Object.entries(json<Record<string, Maand>>("cost_history", {})).sort(([a], [b]) => b.localeCompare(a));

  /** De eigenaar ziet alles; een gebruiker alleen zijn eigen deel, en alleen als de eigenaar dat aanzet. */
  app.get<{ Querystring: { vers?: string } }>("/api/kosten", async (req) => {
    const id = uid(req), eigenaar = id === OWNER_ID;
    if (!eigenaar && !gebruikersZien()) return { eigenaar, zichtbaar: false };
    const o = overzicht(await stand(eigenaar && req.query.vers === "1"));
    if (eigenaar) return { eigenaar, zichtbaar: true, ...o, gebruikersZien: gebruikersZien(), cluster: runtime.enabled, maanden: geschiedenis().map(([maand, m]) => ({ maand, bedrag: m.total, verbruikt: m.spent })) };
    const u = o.gebruikers.find((x) => x.id === id);
    return { eigenaar, zichtbaar: !!u, maand: o.maand, compleet: o.compleet, ...(u ? { bedrag: u.totaal, vast: u.vast, opslag: u.opslag, bytes: u.bytes, budget: u.budget, niveau: u.niveau } : {}),
      maanden: geschiedenis().filter(([, m]) => m.users[id] !== undefined).map(([maand, m]) => ({ maand, bedrag: m.users[id] })) };
  });

  app.put<{ Body: { budget?: number | null; posten?: Post[]; gebruikersZien?: boolean } }>("/api/kosten", {
    preHandler: requireOwner,
    schema: { body: object({ budget: nullableBedrag, gebruikersZien: { type: "boolean" },
      posten: list(object({ naam: { ...string(60), minLength: 1 }, bedrag: { type: "number", exclusiveMinimum: 0, maximum: 100_000 }, per: { type: "string", enum: ["maand", "jaar"] } }, ["naam", "bedrag", "per"]), MAX_ITEMS) }) },
  }, async (req) => {
    const b = req.body;
    db.transaction(() => {
      if (b.budget !== undefined) setSetting("cost_budget", String(parseBudget(b.budget) ?? ""));
      if (b.posten) setSetting("cost_items", JSON.stringify(b.posten.map((p) => ({ naam: p.naam.trim() || "Vaste kosten", bedrag: r2(p.bedrag), per: p.per }))));
      if (b.gebruikersZien !== undefined) setSetting("cost_show_users", b.gebruikersZien ? "1" : "");
    })();
    return { ok: true };
  });

  app.put<{ Params: { id: number }; Body: { budget: number | null } }>("/api/kosten/gebruikers/:id", {
    preHandler: requireOwner, schema: { params: object({ id: integer(1) }, ["id"]), body: object({ budget: nullableBedrag }, ["budget"]) },
  }, async (req, reply) => {
    if (!getUser(req.params.id)) return reply.code(404).send({ error: "Deze gebruiker bestaat niet" });
    setSetting(`cost_budget:${req.params.id}`, String(parseBudget(req.body.budget) ?? ""));
    return { ok: true };
  });
}
