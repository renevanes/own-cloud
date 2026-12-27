/** Een losse pagina van de Dienst waar iemand even langskomt, bijvoorbeeld na het inloggen bij Google of Microsoft. Zonder scripts, en zonder iets te verklappen aan waar hij daarna heen gaat. */
import type { FastifyReply, FastifyRequest } from "fastify";
import { vertaalPagina } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";

const pagina = (titel: string, tekst: string) => `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${titel}</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:0 1.25rem;line-height:1.5;color:#1c2430;background:#f7f8fa;overflow-wrap:anywhere}
h1{font-size:1.6rem}p{font-size:1.1rem}.cloud{font-weight:600;font-size:1.25rem}.code{font-weight:600;font-size:2.2rem;letter-spacing:.12em;margin:.5rem 0}.knop{display:inline-block;padding:.75rem 1.25rem;border-radius:.6rem;background:#0c6b4e;color:#fff;text-decoration:none;font-weight:600}
@media (prefers-color-scheme:dark){body{background:#12161c;color:#e7ebf0}}</style></head>
<body><h1>${titel}</h1>${tekst}</body></html>`;
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** `tekst` is opmaak: wat van iemand anders komt gaat eerst door `esc`. */
export const toonPagina = (req: FastifyRequest, reply: FastifyReply, code: number, titel: string, tekst: string) => reply.code(code).type("text/html; charset=utf-8").header("cache-control", "no-store").header("referrer-policy", "no-referrer").header("x-content-type-options", "nosniff")
  .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'").send(vertaalPagina(taalVan(req), pagina(titel, tekst)));
