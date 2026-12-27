/**
 * De pagina waarop je klant zonder account antwoord geeft op een offerte of een urenbriefje. Geen scripts, geen mail, één antwoord telt.
 * Hij werkt alleen als delen met een link aanstaat, en verdwijnt uit beeld zodra je de link intrekt.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { onderdeelAan } from "../gebruik/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { fail } from "./basis.js";
import { linksOn } from "../bestanden/linksaan.js";

export interface Antwoord { ja: boolean; naam: string; bericht: string }
export interface Voorgelegd {
  eigenaar: number; titel: string; status: "open" | "akkoord" | "nee"; verlopen?: boolean; pdf: Buffer | (() => Buffer);
  /** Verandert wat je voorlegt, dan verandert dit mee: je klant gaat nooit akkoord met iets anders dan er op zijn scherm stond. */
  versie: string;
}
interface Soort<T extends Voorgelegd> {
  bestand: string; dicht: () => boolean;
  /** Kale html, al ontsnapt. */
  kop: (x: T, z: (s: string) => string, hulp: { esc: typeof esc; geld: (c: number) => string; dag: (d: string) => string }) => string;
  tekst: { bekijk: string; akkoord: string; nee: string; verlopen: string };
  bewaar: (x: T, a: Antwoord) => void;
}
type Invoer = { naam?: string; bericht?: string; antwoord?: string; website?: string; versie?: string };
const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);
export const versieVan = (...delen: unknown[]) => crypto.createHash("sha256").update(JSON.stringify(delen)).digest("hex").slice(0, 16);

/** Eén soort vraag aan je klant. `pad` is het adres van de pagina; daaronder staat de pdf. Gebruikt achter een eigen link (hieronder) en op de klantpagina (src/klantpagina). */
export function akkoord<T extends Voorgelegd>(o: Soort<T>) {
  return {
    bestand: `${o.bestand}.pdf`,
    pdf: (reply: FastifyReply, x: T) => stuurPdf(reply, typeof x.pdf === "function" ? x.pdf() : x.pdf, x.titel),
    toon(reply: FastifyReply, x: T, pad: string, terug = "") {
      const z = zegIn(reply), taal = streek(taalVan(reply.request)), klaar = (rest: string) => html(reply, x.titel, `${kop}${rest}${terug ? `<p class="terug"><a href="${terug}">${z("Terug")}</a></p>` : ""}`);
      const kop = `${o.kop(x, z, { esc, geld: (c) => (c / 100).toLocaleString(taal, { style: "currency", currency: "EUR" }), dag: (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString(taal, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) })}<p class="knoppen"><a class="knop licht" href="${pad}/${o.bestand}.pdf">${z(o.tekst.bekijk)}</a></p>`;
      if (x.status !== "open") return klaar(`<p>${z(x.status === "akkoord" ? o.tekst.akkoord : o.tekst.nee)}</p>`);
      if (x.verlopen) return klaar(`<p class="fout">${z(o.tekst.verlopen)}</p>`);
      return klaar(`<form method="post" action="${pad}"><input type="hidden" name="versie" value="${x.versie}"><label>${z("Je naam")}<input name="naam" required maxlength="100" autocomplete="name"></label><label>${z("Opmerking (mag leeg blijven)")}<textarea name="bericht" maxlength="1000" rows="3"></textarea></label>
      <label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><p class="knoppen"><button name="antwoord" value="ja">${z("Ik ga akkoord")}</button><button name="antwoord" value="nee" class="licht">${z("Niet akkoord")}</button></p></form>`);
    },
    async antwoord(req: FastifyRequest, reply: FastifyReply, x: T, pad: string) {
      const b = (req.body ?? {}) as Invoer, naam = schoon(b.naam, 100).replace(/\s+/g, " "); if (o.dicht()) throw fail(503, "Dit is niet gelukt. Probeer het opnieuw.");
      if (b.website || !["ja", "nee"].includes(b.antwoord ?? "")) throw fail(400, "Dit is niet gelukt. Probeer het opnieuw.");
      if (!naam) throw fail(400, "Vul je naam in.");
      checkRateLimit(`akkoord-antwoord:${visitorKey(req.ip)}`, 10, 3600_000);
      if (x.status === "open" && !x.verlopen) {
        if ((b.versie ?? x.versie) !== x.versie) throw fail(409, "Dit is net gewijzigd. Open de pagina opnieuw en bekijk het nog eens.");
        o.bewaar(x, { ja: b.antwoord === "ja", naam, bericht: schoon(b.bericht, 1000) });
        if (runtime.enabled && !(await runtime.waitDurable())) throw fail(503, "We konden dit nog niet zeker opslaan. Open de link over een minuut nog eens.");
      }
      return reply.redirect(pad, 303);
    },
  };
}

/** Een eigen link per stuk: /d/<pad>/<token>. */
export async function akkoordPagina<T extends Voorgelegd>(app: FastifyInstance, deel: string, vraag: ReturnType<typeof akkoord<T>>, zoek: (token: string) => T | undefined) {
  linkPaginas(app);
  type Vraag = { Params: { token: string } };
  const quiet = { logLevel: "silent" as const }, pad = (req: FastifyRequest<Vraag>) => `/d/${deel}/${req.params.token}`;
  const vind = (req: FastifyRequest<Vraag>) => {
    checkRateLimit(`akkoord:${visitorKey(req.ip)}`, 120);
    const x = /^[\w-]{32}$/.test(req.params.token) && linksOn() ? zoek(req.params.token) : undefined;
    if (!x || getUser(x.eigenaar)?.status !== "active" || !onderdeelAan("werk", x.eigenaar)) throw fail(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return x;
  };
  app.get<Vraag>(`/d/${deel}/:token`, quiet, async (req, reply) => vraag.toon(reply, vind(req), pad(req)));
  app.get<Vraag>(`/d/${deel}/:token/${vraag.bestand}`, quiet, async (req, reply) => vraag.pdf(reply, vind(req)));
  app.post<Vraag>(`/d/${deel}/:token`, { ...quiet, bodyLimit: 8192 }, async (req, reply) => vraag.antwoord(req, reply, vind(req), pad(req)));
}
export const stuurPdf = (reply: FastifyReply, pdf: Buffer, naam: string, download = false) => reply.type("application/pdf").header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${naam.replace(/[^\w.-]+/g, "-")}.pdf"`).header("Cache-Control", "private, no-store").send(pdf);
