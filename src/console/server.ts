/**
 * Beheerconsole: draait op je eigen computer (of een Raspberry Pi thuis) en regelt alles wat buiten
 * het cluster ligt — installatie, sleutelbeheer, wekken en herstellen. Start met: npm run beheer
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { taalBerichten, vertaalPagina } from "../taal/berichten.js";
import { taalSchermen, taalVan } from "../taal/index.js";
import { restoreFromAny, restoreFromStore } from "../cluster/backup.js";
import { keysFor } from "../cluster/config.js";
import { makeStore } from "../cluster/stores.js";
import * as catalog from "./catalog.js";
import type { DnsOffer, ServerOffer, StoreOffer } from "./catalog.js";
import { eigenPagina } from "./eigenpagina.js";
import * as extras from "./extras.js";
import { herstelblad } from "./herstelblad.js";
import { zorgBasis } from "./gelijk.js";
import { werkBij } from "./herstelkopie.js";
import { noteerBlad } from "./herstelsleutel.js";
import { opslagAanbod } from "./koppelen.js";
import { busy } from "./bezig.js";
import type { Kluis, Routes, Verzoek } from "./routes/basis.js";
import { gedeeld } from "./routes/index.js";
import { voordeurRoutes, zoekAanbieders } from "./routes/voordeur.js";
import { vergeet } from "./starten.js";
import { Vault, type AdminConfig } from "./vault.js";
import { rewriteUrl } from "../weg.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const LOCAL = process.env.EIGEN_CONSOLE_LOCAL === "1";
const vault = new Vault(process.env.EIGEN_VAULT ?? path.join(os.homedir(), ".eigen-cloud", "kluis.json"));

// Alle aanbieders komen uit de registry (src/cluster/adapters.ts); de testaanbieder "local" alleen met EIGEN_CONSOLE_LOCAL=1.
const serverOffers = (): ServerOffer[] => catalog.serverOffers(LOCAL);
const dnsOffers = (): DnsOffer[] => catalog.dnsOffers(LOCAL);
const storeOffers = (): StoreOffer[] => LOCAL
  ? [...opslagAanbod(true), { id: "localfs", name: "Map op deze computer (test)", owner: "Jijzelf", regions: [{ id: "nl", label: "Lokaal", country: "NL", endpoint: "" }], help: "", signupUrl: "" }]
  : opslagAanbod();

// ───────── Sessie ─────────

let session: { token: string; lastUse: number } | null = null;
const IDLE_MS = 30 * 60_000;
function newSession(reply: FastifyReply) {
  session = { token: crypto.randomBytes(24).toString("hex"), lastUse: Date.now() };
  reply.setCookie("beheer", session.token, { httpOnly: true, sameSite: "strict", path: "/" });
}

function hasSession(req: FastifyRequest) {
  // Tijdens het overstappen of het maken van opslag niet op slot: dat loopt op de achtergrond verder en moet de kluis kunnen bijwerken.
  if (session && Date.now() - session.lastUse > IDLE_MS && !busy()) { vault.lock(); session = null; }
  const t = req.cookies.beheer;
  return !!(vault.unlocked() && session && t && t.length === session.token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(session.token)));
}

async function requireUnlocked(req: FastifyRequest, reply: FastifyReply) {
  if (!hasSession(req)) return reply.code(401).send({ error: "De kluis is op slot" });
  session!.lastUse = Date.now();
  zorgBasis(vault.config, extras.DIENST_URL());
}

const cfg = () => vault.config!;
/** Opslaan in de kluis; na de start ook naar de opslag (herstelkopie) en het draaiende cluster. */
const save = () => { vault.save(); werkBij(cfg(), (_was, nieuw) => { if (vault.config === nieuw) vault.save(); }); };

/** De open kluis voor alles wat ook in de app draait (routes/). */
const kluis: Kluis = {
  cfg, nu: () => { if (!vault.config) throw new Error("Je kluis is op slot"); return vault.config; }, save, bewaar: () => vault.save(), appUrl, storeOffers, serverOffers, dnsOffers,
  ...(LOCAL ? { testmap: path.dirname(vault.file) } : {}),
  pakket: localKit,
  wis: () => { vault.destroy(); session = null; },
};

// ───────── Hulpjes ─────────

/**
 * Alleen voor tests (EIGEN_CONSOLE_LOCAL=1 en EIGEN_TEST_KIT_LOCAL=1): het pakket van een Dienst op deze computer
 * laten draaien (lokale "aanbieder" en opslag in een map per bestelling), zodat slapen, overstappen en wekken
 * met echte processen te testen zijn.
 */
function localKit(kit: extras.Kit, orderId: string): extras.Kit {
  if (!LOCAL || process.env.EIGEN_TEST_KIT_LOCAL !== "1") return kit;
  const dir = path.dirname(vault.file);
  return {
    ...kit,
    provider: { id: "local", fields: { baseDir: path.join(dir, `servers-${orderId}`) } },
    storage: kit.storage.map((s) => ({ ...s, offer: "localfs", region: "nl", dir: path.join(dir, "opslag", `${orderId}-${s.purpose}`) })),
    placement: [
      ...([["ams", "NL"], ["fra", "DE"], ["hel", "FI"]] as const).slice(0, kit.policy.minDataNodes).map(([region, country]) => ({ provider: "local", region, size: "local", country, kind: "data" as const })),
      { provider: "local", region: "hel", size: "local", country: "FI", kind: "witness" },
    ],
  };
}

// ───────── Server ─────────

export async function buildConsole() {
  const app = Fastify({ rewriteUrl, logger: false, bodyLimit: 2 * 1024 * 1024 });
  eigenPagina(app);
  await app.register(cookie);
  taalSchermen(app, path.resolve(here, "../../web-console"), "web-console", [["/shared/", path.resolve(here, "../../web/shared"), "web/shared"]]);
  taalBerichten(app, /^\/api\//);
  app.addHook("onClose", async () => { vergeet(); }); // niet meer op de cloud wachten als de console stopt
  app.addHook("onRequest", async (req) => { if (req.url.startsWith("/api/")) extras.zetTaalDienst(taalVan(req)); });
  await app.register(fastifyStatic, { root: path.resolve(here, "../../web-console"), prefix: "/" });
  await app.register(fastifyStatic, { root: path.resolve(here, "../../web/shared"), prefix: "/shared/", decorateReply: false });
  await app.register(fastifyStatic, { root: path.resolve(here, "../../web/kluis/hulp"), prefix: "/kluis/hulp/", decorateReply: false }); // leest de code op het herstelblad
  await app.register(fastifyStatic, { root: path.resolve(here, "../../web/fonts"), prefix: "/fonts/", decorateReply: false });
  app.setErrorHandler((err, _req, reply) => reply.code((err as { statusCode?: number }).statusCode ?? 500).send({ error: (err as Error).message }));

  // De lijst van aanbieders (met wie er antwoordt) alvast ophalen, zodat de eerste stap weet of er een aanbieder is.
  void zoekAanbieders().catch(() => {});
  voordeurRoutes(app as unknown as Routes, {
    open: () => vault.config, bestaat: () => vault.exists(), storeOffers, serverOffers, dnsOffers,
    kluis: (req: Verzoek) => ({ vault: vault.exists(), unlocked: hasSession(req as unknown as FastifyRequest), keyLock: vault.exists() && vault.lockedWithKey() }),
    maak: (reply, wachtwoordzin, c, metSleutel) => { vault.create(wachtwoordzin, c, metSleutel); newSession(reply as unknown as FastifyReply); },
  });

  // Wachtwoordzin vergeten: de kluis van dit toestel wissen (je cloud blijft draaien; herstellen kan met de herstelsleutel).
  app.post<{ Body: { confirm?: boolean } }>("/api/vault/forget", async (req, reply) => {
    if (req.body?.confirm !== true) return reply.code(400).send({ error: "Bevestig dat je de kluis wilt wissen" });
    vault.destroy();
    session = null;
    return { ok: true };
  });

  app.post<{ Body: { passphrase: string } }>("/api/unlock", async (req, reply) => {
    try { vault.unlock(req.body?.passphrase ?? ""); } catch (e) { await new Promise((r) => setTimeout(r, 800)); return reply.code(401).send({ error: (e as Error).message }); }
    newSession(reply);
    return { ok: true };
  });

  app.register(async (s) => {
    s.addHook("preHandler", requireUnlocked);

    gedeeld(s as unknown as Routes, kluis);
    s.post("/api/lock", async () => { vault.lock(); session = null; return { ok: true }; });
    s.get("/api/recovery-sheet", async (req, reply) => {
      if (cfg().console.techniek) return reply.code(403).send({ error: "Deze kluis kan minder. De volle kluis blijft van de eigenaar." });
      const blad = herstelblad(cfg());
      noteerBlad(cfg()); save();
      reply.header("content-type", "text/html; charset=utf-8");
      return vertaalPagina(taalVan(req), blad);
    });

    s.post("/api/drill", async (_req, reply) => {
      const c = cfg();
      if (c.console.techniek) return reply.code(403).send({ error: "Deze kluis kan minder. De volle kluis blijft van de eigenaar." });
      const keys = keysFor(c);
      const results: { store: string; ok: boolean; detail: string }[] = [];
      for (const st of c.stores.map(makeStore)) {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drill-"));
        try {
          const r = await restoreFromStore(st, keys.db!, path.join(tmp, "x.sqlite"));
          results.push({ store: st.name, ok: !!r, detail: r ? `bijgewerkt tot ${new Date(r.lastTs ?? 0).toLocaleString("nl-NL")}` : "geen back-up gevonden" });
        } catch (e) {
          results.push({ store: st.name, ok: false, detail: (e as Error).message });
        } finally {
          fs.rmSync(tmp, { recursive: true, force: true });
        }
      }
      return { results };
    });

    s.get<{ Querystring: { until?: string } }>("/api/download-db", async (req, reply) => {
      const c = cfg();
      if (c.console.techniek) return reply.code(403).send({ error: "Deze kluis kan minder. De volle kluis blijft van de eigenaar." });
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "db-"));
      const file = path.join(tmp, "eigen-cloud.sqlite");
      const r = await restoreFromAny(c.stores.map(makeStore), keysFor(c).db!, file, { until: req.query.until ? Date.parse(req.query.until) : undefined });
      if (!r) return reply.code(404).send({ error: "Geen back-up gevonden" });
      reply.header("content-type", "application/vnd.sqlite3");
      reply.header("content-disposition", `attachment; filename="eigen-cloud-${new Date(r.lastTs ?? Date.now()).toISOString().slice(0, 16).replace(":", "")}.sqlite"`);
      const stream = fs.createReadStream(file);
      stream.on("close", () => fs.rmSync(tmp, { recursive: true, force: true }));
      return reply.send(stream);
    });
  });

  return app;
}

function appUrl(c: AdminConfig) {
  if (LOCAL && c.console.firstLaunch?.apiUrl) return c.console.firstLaunch.apiUrl;
  return c.domain ? `https://cloud.${c.domain}` : null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.CONSOLE_PORT ?? 4000);
  const host = process.env.CONSOLE_HOST ?? "127.0.0.1";
  const app = await buildConsole();
  await app.listen({ port, host });
  const url = `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`;
  console.log(`🐌 Beheerconsole: ${url}`);
  if (!process.env.NO_OPEN) {
    // Browser openen (Windows, macOS, Linux).
    const { spawn } = await import("node:child_process");
    const cmd = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
    try { spawn(cmd[0] as string, cmd[1] as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* geen browser */ }
  }
}
