/**
 * De eerste start op een kastje (kastje/LEESMIJ.md). Zolang er nog geen cloud op staat, vraagt het kastje hier hoe je heet en welk wachtwoord je wilt, en
 * maakt het zelf zijn sleutels. Of je gaat verder met de back-up op een schijf (terug.ts). Daarna gaat main.ts gewoon door, met de instellingen die hier zijn geschreven.
 *
 * Wie dit scherm als eerste invult, is de eigenaar. Het is alleen op je eigen netwerk te zien (kastje/host/kastje.py zet de deur naar buiten dicht) en
 * alleen over een versleutelde verbinding. Is het eenmaal ingevuld, dan bestaat dit scherm niet meer.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { writeClusterConfig } from "../cluster/config.js";
import { taalSchermen } from "../taal/index.js";
import { kastjeConfig } from "./config.js";
import { schijven, uitBackup } from "./terug.js";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** Alleen wat dit scherm nodig heeft; de rest van de webapp hoort bij een cloud die draait. */
const OPEN = /^\/(?:kastje|shared|fonts)\/|^\/icon\.svg$/;
export const MIN_WACHTWOORD = 10;

/** Op een kastje, en er is nog geen cloud. */
export const nogLeeg = (cfgFile: string) => process.env.KASTJE === "1" && !fs.existsSync(cfgFile);

/** Het scherm van de eerste start. `ingericht`: iemand heeft het kastje in gebruik genomen en de instellingen staan er. */
export async function beginApp(cfgFile: string, dataDir: string, web = WEB): Promise<{ app: FastifyInstance; ingericht: Promise<void> }> {
  // Zonder instellingen maar met gegevens: dan is er iets weg, en zou opnieuw beginnen een lege cloud over de oude heen zetten.
  const kwijt = fs.existsSync(path.join(dataDir, "eigen-cloud.sqlite"));
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024, trustProxy: ["loopback"] });
  let klaar!: () => void;
  const ingericht = new Promise<void>((r) => { klaar = r; });

  app.addHook("onRequest", async (req, reply) => {
    const pad = req.url.split("?")[0];
    reply.header("X-Content-Type-Options", "nosniff").header("Referrer-Policy", "no-referrer").header("Content-Security-Policy", CSP);
    if (pad.startsWith("/api/") || pad === "/healthz") return void reply.header("Cache-Control", "no-store");
    if (!OPEN.test(pad)) return reply.redirect("/kastje/", 302);
  });
  taalSchermen(app, web, "web");
  await app.register(fastifyStatic, { root: web, prefix: "/" });

  // De app en het wachtscherm vragen dit, om te weten wat er op dit adres staat.
  app.get("/healthz", async (req, reply) => reply.code(/[?&]klaar=1/.test(req.url) ? 503 : 200).send({ ok: true, kastje: "nieuw" }));
  app.all("/api/*", async (_req, reply) => reply.code(401).send({ error: "Dit kastje is nog niet in gebruik genomen.", kastje: "nieuw" }));
  app.get("/api/kastje", async () => ({ kastje: kwijt ? "kwijt" : "nieuw", schijven: kwijt ? [] : schijven() }));
  const mag = async (req: FastifyRequest, reply: FastifyReply) => {
    // Een andere website mag dit niet namens jou invullen.
    const van = req.headers["sec-fetch-site"];
    if (van !== undefined && van !== "same-origin") return reply.code(403).send({ error: "Open dit scherm op het kastje zelf." });
    if (kwijt) return reply.code(409).send({ error: "Op dit kastje staan al gegevens. Zet het bestand voor het kastje opnieuw op een kaartje om leeg te beginnen." });
  };
  app.post<{ Body: { naam: string; wachtwoord: string } }>("/api/kastje/nieuw", {
    schema: { body: { type: "object", additionalProperties: false, required: ["naam", "wachtwoord"], properties: { naam: { type: "string", maxLength: 60 }, wachtwoord: { type: "string", maxLength: 200 } } } },
    preHandler: mag,
  }, async (req, reply) => {
    const naam = req.body.naam.trim();
    if (!naam) return reply.code(400).send({ error: "Vul je naam in." });
    if (req.body.wachtwoord.length < MIN_WACHTWOORD) return reply.code(400).send({ error: `Kies een wachtwoord van minstens ${MIN_WACHTWOORD} tekens.` });
    // Twee mensen tegelijk: de eerste wint, de tweede hoort dat het al gebeurd is.
    if (fs.existsSync(cfgFile)) return reply.code(409).send({ error: "Iemand anders nam dit kastje net in gebruik." });
    const cfg = kastjeConfig({ naam, wachtwoord: req.body.wachtwoord });
    writeClusterConfig(cfgFile, cfg);
    setTimeout(klaar, 200); // eerst het antwoord de deur uit
    return { ok: true, sleutel: cfg.kastje.sleutel };
  });
  let bezig = false;
  app.post<{ Body: { schijf: string; sleutel: string } }>("/api/kastje/terug", {
    schema: { body: { type: "object", additionalProperties: false, required: ["schijf", "sleutel"], properties: { schijf: { type: "string", pattern: "^[A-Za-z0-9-]{4,40}$" }, sleutel: { type: "string", maxLength: 200 } } } },
    preHandler: mag,
  }, async (req, reply) => {
    if (bezig) return reply.code(409).send({ error: "Je kastje kijkt nog op de schijf. Wacht even." });
    bezig = true;
    try {
      const cfg = await uitBackup(req.body.schijf, req.body.sleutel);
      if (fs.existsSync(cfgFile)) return reply.code(409).send({ error: "Iemand anders nam dit kastje net in gebruik." });
      writeClusterConfig(cfgFile, cfg);
      setTimeout(klaar, 200);
      return { ok: true };
    } catch (e) {
      const f = e as Error & { statusCode?: number };
      if (!f.statusCode) console.warn("verdergaan met een back-up:", f.message);
      return reply.code(f.statusCode ?? 500).send({ error: f.statusCode ? f.message : "Dat lukte niet. Probeer het zo nog eens." });
    } finally { bezig = false; }
  });

  return { app, ingericht };
}

/** Klaar zodra het kastje in gebruik is; daarna is de poort vrij voor de cloud zelf. */
export async function begin(cfgFile: string, dataDir: string, poort: number): Promise<void> {
  const { app, ingericht } = await beginApp(cfgFile, dataDir);
  await app.listen({ port: poort, host: "0.0.0.0" });
  console.log("🏠 Dit kastje is nog leeg: open het met de app of op https://eigencloud.local");
  await ingericht;
  await app.close();
}
