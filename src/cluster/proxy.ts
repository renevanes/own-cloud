import crypto from "node:crypto";
import net from "node:net";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { maakAgent, request } from "../verkeer.js";
import { config } from "../config.js";
import { pipeline } from "node:stream/promises";

const agents = new Map<string, ReturnType<typeof maakAgent>>();
function agentFor(servername?: string) {
  const k = servername ?? "";
  let a = agents.get(k);
  if (!a) agents.set(k, (a = maakAgent({ connect: servername ? { servername } : {} })));
  return a;
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "proxy-connection", "te", "trailer", "host"]);

/**
 * Wie er echt aanklopt. De webserver ervoor ziet bij een doorgestuurd verzoek alleen de andere server, dus geven servers het adres van de
 * bezoeker ondertekend mee. Zo tellen limieten en logboek voor de bezoeker, en kan niemand van buiten doen alsof zijn verzoek al is doorgestuurd.
 */
const BEZOEKER = "x-eigen-bezoeker";
const teken = (ip: string) => crypto.createHmac("sha256", config.sessionSecret).update(`doorgestuurd:${ip}`).digest("base64url");
export function doorgestuurdVoor(req: FastifyRequest): string | null {
  const [ip, sig, rest] = String(req.headers[BEZOEKER] ?? "").split(" ");
  if (!ip || !sig || rest !== undefined || !net.isIP(ip)) return null;
  const a = Buffer.from(sig), b = Buffer.from(teken(ip));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? ip : null;
}
/** Hoort vóór alles wat naar req.ip kijkt. */
export function installBezoeker(app: FastifyInstance) {
  app.addHook("onRequest", async (req) => {
    const ip = doorgestuurdVoor(req);
    if (ip) Object.defineProperty(req, "ip", { value: ip });
  });
}

/**
 * Stuurt een API-verzoek door naar de leider. Gebeurt vóór het inlezen van de body, zodat ook uploads (multipart) werken.
 * In productie: https://<ip-van-leider> met TLS-servernaam cloud.<domein> (geldig certificaat via DNS-01).
 */
export async function proxyTo(target: string, servername: string | undefined, req: FastifyRequest, reply: FastifyReply) {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && v !== undefined) headers[k] = Array.isArray(v) ? v.join(", ") : v;
  if (servername) headers.host = servername;
  headers["x-forwarded-for"] = req.ip;
  headers[BEZOEKER] = `${req.ip} ${teken(req.ip)}`;
  headers["x-eigen-proxied"] = "1"; // voor servers met een versie die de regel hierboven nog niet kent
  reply.hijack();
  try {
    const r = await request(target.replace(/\/$/, "") + req.url, {
      method: req.method as "GET",
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : req.raw,
      dispatcher: agentFor(servername),
      headersTimeout: 30_000,
      bodyTimeout: 5 * 60_000, // zo lang niets meer van de leider: dan komt er ook niets meer
    });
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(r.headers)) if (!HOP.has(k) && v !== undefined) out[k] = v as string | string[];
    reply.raw.writeHead(r.statusCode, out);
    // `pipeline` wacht op een trage ontvanger. Zonder dat staat een groot bestand helemaal in het geheugen van deze server.
    await pipeline(r.body, reply.raw);
  } catch (e) {
    if (!reply.raw.headersSent) {
      reply.raw.writeHead(503, { "content-type": "application/json" });
      reply.raw.end(JSON.stringify({ error: "Leider tijdelijk onbereikbaar, probeer het zo opnieuw" }));
    } else reply.raw.destroy(e as Error);
  }
}
