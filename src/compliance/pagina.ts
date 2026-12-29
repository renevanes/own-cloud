/**
 * De openbare privacyverklaring, en een formulier waarmee iemand vraagt welke gegevens je hebt. Allebei staan ze uit tot de eigenaar ze aanzet. Er staat alleen
 * wat die zelf vastlegde. Wat iemand invult komt bij Vragen van mensen (registers.ts), en er gaat geen mail uit: anders kon een ander hiermee mail laten sturen.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import { esc, html, linkPaginas, zegIn } from "../bestanden/linkslot.js";
import { db } from "../db.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { eis, fout } from "./basis.js";
import { naarHtml } from "./documenten.js";
import { openbaar, PRIVACY_PAD } from "./privacystand.js";
import { bewaar, REGISTERS } from "./registers.js";
import { verklaringen } from "./stand.js";

type Velden = Record<string, string | undefined>;
const UUR = 36e5, MAX_OPEN = 100;
const SOORTEN = REGISTERS.verzoeken.velden.find((v) => v.id === "soort")!.keuzes!;
/** Gelezen vanaf de kant van wie het vraagt. */
const JOUW: Record<string, string> = { inzage: "Welke gegevens hebben jullie van mij?", verbeteren: "Er klopt iets niet", verwijderen: "Verwijder mijn gegevens", meenemen: "Ik wil mijn gegevens meenemen", bezwaar: "Gebruik mijn gegevens niet meer" };

export async function privacyPagina(app: FastifyInstance) {
  linkPaginas(app);
  const tekst = () => (openbaar().pagina && verklaringen(Date.now()).get("doc:privacyverklaring")?.tekst) || null;
  const toon = (reply: FastifyReply, b: Velden = {}, mis = "") => {
    const t = tekst(), z = zegIn(reply); if (!t) throw fout(404, "Deze pagina bestaat niet");
    const veld = (naam: string, kop: string, max: number, extra = "") => `<label class="vraag"><span>${z(kop)}</span><input name="${naam}" required maxlength="${max}" ${extra} value="${esc(b[naam] ?? "")}"></label>`;
    return html(reply, z("Privacyverklaring"), `${naarHtml(t)}${openbaar().vragen ? `<h2>${z("Een vraag over je gegevens")}</h2><p>${z("Je krijgt binnen een maand antwoord. We kunnen eerst vragen of je het echt zelf bent.")}</p>${mis ? `<p class="fout" role="alert">${esc(z(mis))}</p>` : ""}
      <form method="post" action="${PRIVACY_PAD}"><label class="vraag"><span>${z("Wat wil je vragen?")}</span><select name="soort">${SOORTEN.map(([k]) => `<option value="${k}"${b.soort === k ? " selected" : ""}>${z(JOUW[k])}</option>`).join("")}</select></label>
      ${veld("naam", "Je naam", 100, 'autocomplete="name"')}${veld("mail", "Je mailadres", 200, 'type="email" autocomplete="email"')}
      <label class="vraag"><span>${z("Je vraag")} <small>${z("(mag leeg blijven)")}</small></span><textarea name="vraag" rows="4" maxlength="2000">${esc(b.vraag ?? "")}</textarea></label>
      <label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button>${z("Versturen")}</button></form>
      <p class="klein">${z("We gebruiken dit alleen om je vraag te beantwoorden.")}</p>` : ""}`, "privacy");
  };
  const stil = { logLevel: "silent" as const };
  app.get(PRIVACY_PAD, stil, async (req, reply) => { checkRateLimit(`privacy:${visitorKey(req.ip)}`, 120); return toon(reply); });
  app.post<{ Body: Velden }>(PRIVACY_PAD, { ...stil, bodyLimit: 16_384 }, async (req, reply) => {
    if (!tekst() || !openbaar().vragen) throw fout(404, "Deze pagina bestaat niet");
    checkRateLimit(`privacyvraag:${visitorKey(req.ip)}`, 5, UUR); checkRateLimit("privacyvraag", 60, 24 * UUR); eis();
    const b = req.body ?? {}, z = zegIn(reply), naam = (b.naam ?? "").trim(), adres = (b.mail ?? "").trim();
    // Wie het verborgen veld invult is geen mens. Die krijgt gewoon te zien dat het gelukt is.
    if (!b.website) {
      if (!naam || naam.length > 100 || adres.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) return toon(reply.code(400), b, "Vul je naam en je mailadres in");
      if ((db.prepare("SELECT COUNT(*) FROM compliance_register WHERE soort = 'verzoeken' AND weg = 0 AND door = 0").pluck().get() as number) >= MAX_OPEN) return toon(reply.code(429), b, "Er zijn nu te veel vragen. Probeer het later opnieuw.");
      bewaar("verzoeken", null, { naam, adres, soort: b.soort, bericht: (b.vraag ?? "").slice(0, 2000), ontvangen: new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }) }, 0, false);
    }
    return html(reply, z("Gelukt"), `<h1>${z("Je vraag is binnen")}</h1><p>${z("Je krijgt binnen een maand antwoord. We kunnen eerst vragen of je het echt zelf bent.")}</p><p><a href="${PRIVACY_PAD}">${z("Terug naar de privacyverklaring")}</a></p>`, "privacy");
  });
}
