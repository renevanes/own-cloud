/** Wat zonder open kluis werkt: hoe ver je bent, een aanbieder uitzoeken, en een kluis maken (nieuw, of terughalen met je herstelsleutel). */
import type { StoreConfig } from "../../cluster/stores.js";
import * as extras from "../extras.js";
import { leesBladCode, zoekMetBlad } from "../herstelsleutel.js";
import { bewaarLogin, cloudConfig, dienstConfig, klantConfig, type CloudInput } from "../nieuwekluis.js";
import { AlEenBlad, haalOp, vergeetOpgehaald } from "../ophalen.js";
import { haalTechniek, vergeetTechniek } from "../techniekkluis.js";
import type { AdminConfig } from "../vault.js";
import type { Aanbod, Antwoord, Routes, Verzoek } from "./basis.js";
import { brandCached } from "./dienst.js";

export interface Voordeur extends Aanbod {
  /** De open kluis; null als hij op slot is of er nog geen is. */
  open(): AdminConfig | null;
  bestaat(): boolean;
  /** Wat het scherm over de kluis moet weten: vault, unlocked, keyLock, en in de app ook je vingerafdruk. */
  kluis(req: Verzoek): Record<string, unknown>;
  /** Een nieuwe kluis, meteen open. `metSleutel`: geen wachtwoordzin; de herstelsleutel opent hem (in de app samen met je vingerafdruk). */
  maak(reply: Antwoord, wachtwoordzin: string, c: AdminConfig, metSleutel: boolean): void;
}

interface Slot { passphrase?: string; useKey?: boolean }
export const fout = (e: unknown) => ({ error: (e as Error).message, ...(e instanceof AlEenBlad ? { blad: e.blad } : {}) });

/** Inloggen bij de dienst vóórdat er een kluis is (herstellen op een nieuw apparaat). Alleen in het geheugen. */
let herstel: { email: string; token?: string; base?: string } | null = null;
/** Hoeveel aanbieders uit de openbare lijst er antwoordden; de eerste stap wil weten of er een is. */
let bekend: number | undefined;
export async function zoekAanbieders() {
  const lijst = await extras.aanbieders();
  bekend = lijst.filter((a) => a.bereikbaar).length;
  return lijst;
}

function sleutelVan(x?: string) {
  const key = (x ?? "").replace(/[^0-9a-f]/gi, "").toLowerCase();
  if (key.length !== 64) throw new Error("De sleutel bestaat uit 64 tekens (0–9 en a–f)");
  return key;
}

/** Alles van het blad: de eerste opslag die antwoordt. Lukt er geen, dan de fout van de eerste. */
async function metCode(code: string): Promise<AdminConfig> {
  const { sleutel, stores } = leesBladCode(code);
  if (!stores.length) throw new Error("Op dit blad staat nog geen opslag. Vul hem hieronder zelf in.");
  let mis: unknown;
  for (const st of stores) try { return (await zoekMetBlad(sleutel, st)).config; } catch (e) { mis ??= e; }
  throw mis;
}

export function voordeurRoutes(s: Routes, v: Voordeur) {
  /** Eén manier om een kluis te maken: `inhoud` zegt wat erin komt. */
  const nieuw = <T extends { Body: Slot }>(pad: string, bezet: string, inhoud: (b: T["Body"]) => AdminConfig | Promise<AdminConfig>) =>
    s.post<{ Body: Slot }>(pad, async (req, reply) => {
      if (v.bestaat()) return reply.code(409).send({ error: bezet });
      const b = req.body ?? {}, metSleutel = b.useKey === true;
      try {
        const c = await inhoud(b);
        if (!metSleutel && (b.passphrase ?? "").length < 12) throw new Error("Kies een wachtwoordzin van minstens 12 tekens");
        v.maak(reply, b.passphrase ?? "", c, metSleutel);
      } catch (e) { return reply.code(400).send(fout(e)); }
      herstel = null; vergeetOpgehaald();
      return { ok: true };
    });

  s.get("/api/state", async (req) => {
    // De lijst alvast ophalen, zonder erop te wachten.
    if (bekend === undefined) { bekend = 0; void zoekAanbieders().catch(() => {}); }
    const c = v.open(), k = c?.console;
    return {
      ...v.kluis(req),
      step: k?.step ?? null, done: k?.done ?? false, domain: c?.domain ?? null,
      offers: { stores: v.storeOffers(), servers: v.serverOffers(), dns: v.dnsOffers() },
      dienst: !!(extras.defaultDienst() || k?.dienst?.url || bekend),
      aanbieder: k?.dienst?.url ?? null,
      domainMode: k?.domainMode ?? null,
      scaleway: { signup: extras.SCW_SIGNUP_URL, keys: extras.SCW_KEYS_URL },
    };
  });

  // ── De dienst en domeinnamen, voor de eerste stap ──
  const base = () => extras.baseOf(v.open());
  s.get("/api/dienst/info", async (_req, reply) => {
    try { return await extras.dienstInfo(base()); } catch (e) { return reply.code(502).send(fout(e)); }
  });
  s.get<{ Querystring: { name?: string } }>("/api/dienst/check", async (req, reply) => {
    try { return await extras.dienstCheck(req.query.name ?? "", base(), v.open()?.console.dienst?.token); } catch (e) { return reply.code(400).send(fout(e)); }
  });

  // ── Aanbieders: de openbare lijst, hun huisstijl en uitnodigingscodes ──
  s.get("/api/aanbieders", async () => ({ aanbieders: await zoekAanbieders(), gekozen: v.open()?.console.dienst?.url ?? null }));
  s.get<{ Querystring: { url?: string } }>("/api/aanbieder/brand", async (req, reply) => {
    try { return await brandCached(extras.cleanDienstUrl(req.query.url ?? "")); } catch (e) { return reply.code(400).send(fout(e)); }
  });
  s.get<{ Querystring: { url?: string; code?: string } }>("/api/aanbieder/invite", async (req, reply) => {
    try { return await extras.dienstInvite(extras.cleanDienstUrl(req.query.url ?? ""), req.query.code ?? ""); } catch (e) { return reply.code(400).send(fout(e)); }
  });

  // ── Een kluis maken ──
  nieuw<{ Body: CloudInput & Slot }>("/api/setup/create", "Er is al een kluis. Ontgrendel hem.", (b) => { const c = cloudConfig(b); bewaarLogin(c, b); return c; });
  // Aanbieder worden zonder eigen cloud: een kluis alleen voor de Dienst (herstelsleutel zoals bij een cloud).
  nieuw("/api/setup/aanbieder", "Er is al een kluis. Ontgrendel hem.", () => dienstConfig());

  // Een cloud nemen bij een aanbieder: eerst alleen de kluis en bij wie; inloggen, je adres en je pakket komen daarna (web-console/klant.js).
  nieuw<{ Body: Slot & { url?: string; invite?: string } }>("/api/setup/klant", "Er is al een kluis. Ontgrendel hem.", async (b) => {
    const c = klantConfig();
    await extras.dienstSelect(c, b.url ?? "", b.invite || undefined);
    return c;
  });

  const BEZET = "Er is al een kluis op dit apparaat";
  nieuw<{ Body: Slot & { masterKey?: string; store?: StoreConfig; /** De gescande code van het herstelblad, in plaats van overtypen. */ blad?: string } }>("/api/setup/recover", BEZET, async (b) => {
    // Bucketnaam vergeten? Dan zoeken we hem op met de sleutel van de opslag.
    const c = b.blad ? await metCode(b.blad) : (await zoekMetBlad(sleutelVan(b.masterKey), b.store!)).config;
    // Een kluis alleen voor een Dienst (herstelkopie uit zijn back-upbucket) heeft geen cloud om "klaar" te zijn.
    return { ...c, console: { ...c.console, ...(c.console?.alleenDienst ? {} : { step: "klaar", done: true }), keyConfirmed: true } };
  });

  // De cloud draait nog, maar staat hier niet in de kluis: met een code uit de cloud zelf (ophalen.ts).
  nieuw<{ Body: Slot & { adres?: string; code?: string; toch?: boolean } }>("/api/setup/ophalen", BEZET, (b) => haalOp(b));
  // De beperkte kluis van het technisch beheer: een andere code, zonder hoofdsleutel en zonder herstelblad.
  nieuw<{ Body: Slot & { adres?: string; code?: string } }>("/api/setup/techniek", BEZET, async (b) => {
    if (b.useKey) throw new Error("Kies een wachtwoordzin. Deze kluis heeft geen herstelblad.");
    const c = await haalTechniek(b);
    vergeetTechniek();
    return c;
  });

  // Herstellen via de Eigen Cloud Dienst: inloggen met een code; opslag en sleutels komen uit je pakket.
  s.post<{ Body: { email: string; url?: string } }>("/api/recover/dienst/login", async (req, reply) => {
    try {
      const b = req.body?.url ? extras.cleanDienstUrl(req.body.url) : extras.defaultDienst();
      herstel = { email: await extras.dienstStartLogin(req.body?.email, b), base: b };
      return { ok: true };
    } catch (e) { return reply.code(400).send(fout(e)); }
  });
  s.post<{ Body: { code: string } }>("/api/recover/dienst/verify", async (req, reply) => {
    if (!herstel) return reply.code(400).send({ error: "Vul eerst je e-mailadres in" });
    try { herstel.token = await extras.dienstFinishLogin(herstel.email, req.body?.code, herstel.base); return { ok: true }; } catch (e) { return reply.code(400).send(fout(e)); }
  });
  nieuw<{ Body: Slot & { masterKey?: string } }>("/api/setup/recover-dienst", BEZET, async (b) => {
    const h = herstel;
    if (!h?.token) throw new Error("Log eerst in bij de dienst");
    const key = sleutelVan(b.masterKey), { order, kit } = await extras.dienstOrderKit(h.token, h.base);
    let c: AdminConfig | undefined, mis: Error | undefined;
    for (const st of [...kit.storage].sort((x, y) => (x.purpose === "replica" ? -1 : 1) - (y.purpose === "replica" ? -1 : 1))) {
      const region = v.storeOffers().find((o) => o.id === st.offer)?.regions.find((r) => r.id === st.region);
      if (!region) continue;
      try {
        c = (await zoekMetBlad(key, { name: `${st.offer}-${st.region}`, type: "s3", purpose: st.purpose, country: region.country, endpoint: region.endpoint, region: st.region, accessKey: st.accessKey, secretKey: st.secretKey })).config;
        break;
      } catch (e) { mis = e as Error; }
    }
    if (!c) throw mis ?? new Error("Geen opslag gevonden in je pakket");
    const dienst = { ...(h.base && h.base !== extras.DIENST_URL() ? { url: h.base } : {}), email: h.email, token: h.token, orderId: order.id, bundle: order.bundle, applied: true };
    return { ...c, console: { ...c.console, step: "klaar", done: true, keyConfirmed: true, dienst, maxUsers: kit.users ?? c.console.maxUsers } } as AdminConfig;
  });
}
