/**
 * De beheerconsole is alleen voor wie achter deze computer zit. Een website die je toevallig open hebt, kan zijn eigen naam naar jouw
 * computer laten wijzen en zo doen alsof hij de console is. Daarom antwoordt de console alleen op namen die niemand van buiten kan
 * hebben: een IP-adres, localhost, een naam op je eigen netwerk, of een naam die je zelf opgeeft met CONSOLE_NAAM (komma's ertussen).
 * Wijzigen kan alleen vanaf de eigen pagina, en die laadt niets van buiten.
 */
import net from "node:net";
import type { FastifyInstance } from "fastify";

const THUIS = /\.(?:localhost|local|lan|home|internal|localdomain|home\.arpa)$/;

export function eigenNaam(host: string | undefined, zelf = process.env.CONSOLE_NAAM ?? ""): boolean {
  const naam = (host ?? "").trim().toLowerCase().replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  if (net.isIP(naam.replace(/^\[(.*)\]$/, "$1"))) return true;
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(naam)) return false;
  return !naam.includes(".") || THUIS.test(naam) || zelf.toLowerCase().split(",").some((x) => x.trim() === naam);
}
const zelfdePagina = (origin: string, host: string | undefined) => { try { return new URL(origin).host === (host ?? "").toLowerCase(); } catch { return false; } };

const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
/** Het herstelblad heeft één knop, en die doet alleen `print()` (de code hieronder is de vingerafdruk daarvan). */
const CSP_BLAD = "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'unsafe-hashes' 'sha256-Ul1RMxNBbPGH9E+ofhdT7m0RVSwiCXU33cMrTtNPpo8='; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export function eigenPagina(app: FastifyInstance) {
  app.addHook("onRequest", async (req, reply) => {
    if (!eigenNaam(req.headers.host)) return reply.code(403).send({ error: "Open de beheerconsole op deze computer zelf, met http://localhost" });
    const van = req.headers.origin;
    if (van !== undefined && req.method !== "GET" && req.method !== "HEAD" && !zelfdePagina(van, req.headers.host)) return reply.code(403).send({ error: "Dit kan alleen vanaf de pagina van de beheerconsole zelf" });
  });
  app.addHook("onSend", async (req, reply) => {
    reply.header("content-security-policy", req.url.startsWith("/api/recovery-sheet") ? CSP_BLAD : CSP)
      .header("x-content-type-options", "nosniff").header("referrer-policy", "no-referrer").header("cross-origin-resource-policy", "same-origin");
    if (req.url.startsWith("/api/")) reply.header("cache-control", "no-store");
  });
}
