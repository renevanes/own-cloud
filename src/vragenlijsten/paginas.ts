/** De vragenlijst voor wie de link heeft. Werkt zonder scripts en zonder account; er gaat nooit mail uit. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { zegBewaard } from "../bewaartermijn/buiten.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { streek, taalVan } from "../taal/index.js";
import { getUser } from "../users.js";
import { aantal, antwoord, dicht, fout, isOpen, linkWerkt, uitslagVan, versie, vragenVan, type Lijst } from "./lijsten.js";
import { MAX_KORT, MAX_LANG, type Antwoord, type Uitslag, type Vraag } from "./vragen.js";

type Velden = Record<string, string | undefined>;
type Verzoek = { Params: { token: string }; Querystring: { klaar?: string; nog?: string }; Body: Velden };
const quiet = { logLevel: "silent" as const };

/** Van een gewoon formulier naar antwoorden. Elk vinkje heeft een eigen naam (v3_1), want van dezelfde naam blijft er maar één over. */
export function uitFormulier(vragen: Vraag[], b: Velden): unknown[] {
  return vragen.map((v, i): Antwoord => {
    const s = (b[`v${i}`] ?? "").trim();
    if (v.soort === "meer") return v.opties!.flatMap((_, n) => (b[`v${i}_${n}`] ? [n] : []));
    if (!s) return null;
    return v.soort === "getal" ? Number(s.replace(",", ".")) : v.soort === "keuze" || v.soort === "cijfer" ? Number(s) : s;
  });
}

/** Eén vraag als veld op een pagina zonder scripts. Ook op een bestelformulier (src/bestellen). */
export function veld(v: Vraag, i: number, b: Velden, z: (s: string) => string) {
  const naam = `v${i}`, nu = b[naam] ?? "", moet = v.verplicht ? " required" : "", kop = `${esc(v.tekst)}${v.verplicht ? "" : ` <small>${z("(mag leeg blijven)")}</small>`}`;
  const knoppen = (rij: [string, string][]) => rij.map(([waarde, tekst]) => `<label class="kies"><input type="radio" name="${naam}" value="${waarde}"${nu === waarde ? " checked" : ""}${moet}><span>${esc(tekst)}</span></label>`).join("");
  if (v.soort === "keuze") return `<fieldset><legend>${kop}</legend>${knoppen(v.opties!.map((o, n) => [String(n), o]))}</fieldset>`;
  if (v.soort === "cijfer") return `<fieldset><legend>${kop}</legend><div class="cijfers">${knoppen(Array.from({ length: v.tot! }, (_, n) => [String(n + 1), String(n + 1)]))}</div></fieldset>`;
  if (v.soort === "meer") return `<fieldset><legend>${kop} <small>${z("Meer dan één mag")}</small></legend>${v.opties!.map((o, n) => `<label class="kies"><input type="checkbox" name="${naam}_${n}" value="1"${b[`${naam}_${n}`] ? " checked" : ""}><span>${esc(o)}</span></label>`).join("")}</fieldset>`;
  if (v.soort === "lang") return `<label class="vraag"><span>${kop}</span><textarea name="${naam}" rows="4" maxlength="${MAX_LANG}"${moet}>${esc(nu)}</textarea></label>`;
  const soort = v.soort === "datum" ? 'type="date"' : v.soort === "getal" ? 'inputmode="decimal" maxlength="20"' : `maxlength="${MAX_KORT}"`;
  return `<label class="vraag"><span>${kop}</span><input name="${naam}" ${soort} value="${esc(nu)}"${moet}></label>`;
}

export function vragenPaginas(app: FastifyInstance) {
  linkPaginas(app);
  const vind = (req: FastifyRequest<Verzoek>) => {
    checkRateLimit(`vragen:${visitorKey(req.ip)}`, 300);
    const l = /^[\w-]{22}$/.test(req.params.token) ? db.prepare("SELECT * FROM vragenlijsten WHERE token = ?").get(req.params.token) as Lijst | undefined : undefined;
    if (!l || l.status === "concept" || !linkWerkt(l)) throw fout(404, "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.");
    return l;
  };
  const koekje = (l: Lijst) => `vl_${l.id.slice(0, 8)}`;

  const kop = (l: Lijst, z: (s: string) => string) => `<h1>${esc(l.titel)}</h1><p>${z("Van")} ${esc(getUser(l.user_id)?.name ?? "")}</p>`;
  function formulier(req: FastifyRequest<Verzoek>, reply: FastifyReply, l: Lijst, b: Velden = {}, mis = "") {
    const z = zegIn(reply);
    return html(reply, l.titel, `${kop(l, z)}${l.uitleg ? `<p class="toelichting">${esc(l.uitleg)}</p>` : ""}${mis ? `<p class="fout" role="alert">${esc(z(mis))}</p>` : ""}
      <form method="post" action="/d/vragen/${l.token}"><input type="hidden" name="versie" value="${versie(l)}">
      ${l.anoniem ? "" : `<label class="vraag"><span>${z("Je naam")}</span><input name="naam" required maxlength="100" autocomplete="name" value="${esc(b.naam ?? "")}"></label>`}
      ${vragenVan(l).map((v, i) => veld(v, i, b, z)).join("")}
      <label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button>${z("Versturen")}</button></form>
      <p class="klein">${z(l.anoniem ? "Dit is anoniem: we bewaren niet wie je bent of wanneer je antwoordde." : "Alleen degene die dit vraagt ziet je naam en je antwoorden.")}${l.samen ? ` ${z("Na het versturen zie je de uitslag tot nu toe, zonder namen.")}` : ""}${zegBewaard(l.user_id) && ` ${z(zegBewaard(l.user_id))}`}</p>`, "vragen");
  }
  function balken(u: Uitslag, z: (s: string) => string, taal: string) {
    const deel = (n: number) => (u.aantal ? Math.round((n / u.aantal) * 100) : 0);
    return `<h2>${esc(u.tekst)}</h2>${u.gemiddelde !== undefined ? `<p>${z("Gemiddeld")} ${u.gemiddelde.toLocaleString(taal)}</p>` : ""}${(u.opties ?? []).map((o) => `<div class="balk"><span>${esc(o.naam)}</span><b>${o.aantal} (${deel(o.aantal)}%)</b><progress max="100" value="${deel(o.aantal)}" aria-hidden="true"></progress></div>`).join("")}`;
  }

  app.get<Verzoek>("/d/vragen/:token", quiet, async (req, reply) => {
    const l = vind(req), z = zegIn(reply), open = isOpen(l), klaar = req.query.klaar === "1" || !!req.cookies[koekje(l)];
    if (klaar && req.query.nog !== "1") {
      const u = l.samen ? uitslagVan(l, false)?.filter((x) => x.opties || x.gemiddelde !== undefined) : undefined;
      return html(reply, l.titel, `${kop(l, z)}<p><b>${z("Bedankt, je antwoord is binnen.")}</b></p>${u?.length ? `${u.map((x) => balken(x, z, streek(taalVan(req)))).join("")}<p class="klein">${z(aantal(l) === 1 ? "1 antwoord" : `${aantal(l)} antwoorden`)}</p>` : ""}${open ? `<p class="terug"><a href="/d/vragen/${l.token}?nog=1">${z("Nog een keer invullen, voor iemand anders")}</a></p>` : ""}`, "vragen");
    }
    if (!open) return html(reply, l.titel, `${kop(l, z)}<p>${z("Deze vragenlijst is gesloten.")}</p>`, "vragen");
    return formulier(req, reply, l);
  });

  app.post<Verzoek>("/d/vragen/:token", { ...quiet, bodyLimit: 512 * 1024 }, async (req, reply) => {
    const l = vind(req), b = req.body ?? {}, waarom = dicht(), naam = (b.naam ?? "").replace(/[\0-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
    if (waarom) throw fout(503, waarom);
    if (b.website) throw fout(400, "Dit is niet gelukt. Probeer het opnieuw.");
    checkRateLimit(`vragenantwoord:${visitorKey(req.ip)}`, 20, 3600e3); checkRateLimit(`vragenantwoord:${l.id}`, 1000, 864e5);
    try {
      if (!l.anoniem && !naam) throw fout(400, "Vul je naam in");
      antwoord(l, naam, uitFormulier(vragenVan(l), b), b.versie ?? "");
    } catch (e) {
      const { statusCode: code, message } = e as Error & { statusCode?: number };
      if (code !== 400) throw e;
      return formulier(req, reply.code(400), l, b, message); // wat er al stond blijft staan
    }
    // Pas 'gelukt' zeggen als er een tweede kopie van is.
    if (runtime.enabled && !(await runtime.waitDurable())) throw fout(503, "We konden dit nog niet zeker opslaan. Probeer het over een minuut opnieuw.");
    return reply.setCookie(koekje(l), "1", { path: `/d/vragen/${l.token}`, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 90 * 86400 }).redirect(`/d/vragen/${l.token}?klaar=1`, 303);
  });
}
