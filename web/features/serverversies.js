/**
 * Is alles van je cloud bijgewerkt? Bij Software (Waar draai ik) staat per server welke versie hij echt draait, of hij meedoet en of zijn
 * gegevens bij zijn. De scheidsrechter hoort erbij: die gaat bij een update als eerste mee. App en webserver van een server gaan altijd
 * samen over op een nieuwe versie; de server meldt die pas als allebei goed gestart zijn.
 */
import { icoon } from "/shared/iconen.js";
import { nieuwer } from "./bijwerken.js";

/** Zo lang niets gehoord: dan weten we niet wat hij nu draait. */
const STIL = 60_000, ACHTER = 100;

/** Per server hoe het staat, en het nieuwste wat er ergens draait. */
export function overzicht(c, nu = Date.now()) {
  const v = c.update?.nodes ?? {}, servers = c.nodes.filter((n) => v[n.id]);
  const nieuwste = servers.map((n) => v[n.id].version).reduce((a, b) => (!a || nieuwer(b, a) ? b : a), null);
  return { nieuwste, servers: servers.map((n) => {
    const versie = v[n.id].version, stil = !n.isSelf && nu - (n.lastContact ?? 0) > STIL;
    const stand = c.update.running?.current === n.id ? "bezig" : stil ? "stil" : !versie || versie === "?" ? "onbekend" : versie === nieuwste ? "goed" : "oud";
    return { naam: n.place || n.id, rol: n.kind === "witness" ? "Scheidsrechter" : n.isLeader ? "Hoofdserver" : "Reserve", versie, stand, achter: n.kind === "data" && n.lag > ACHTER ? n.lag : 0 };
  }) };
}

const STAND = { goed: () => "Bijgewerkt en doet mee", oud: (n) => `Nog niet op versie ${n}`, bezig: () => "Wordt nu bijgewerkt", stil: () => "Antwoordt niet", onbekend: () => "Versie nog niet bekend" };

function maak({ esc }) {
  return {
    teken(c) {
      const plek = document.querySelector("#serverVersies"); if (!plek || !c.update?.nodes) return;
      const { nieuwste, servers } = overzicht(c), goed = servers.filter((s) => s.stand === "goed").length, alles = goed === servers.length;
      const kop = servers.length === 1 ? (alles ? "Je server is bijgewerkt." : "") : alles ? `Alle ${servers.length} servers zijn bijgewerkt en doen mee.` : `${goed} van de ${servers.length} servers zijn klaar.`;
      const html = `${kop ? `<p class="${alles ? "ok" : ""}">${kop}</p>` : ""}<ul>${servers.map((s) => `<li data-stand="${s.stand}">${icoon(s.stand === "goed" ? "vink" : s.stand === "stil" ? "let-op" : "klok")}<span><b>${esc(s.naam)}</b><small>${s.rol}. ${STAND[s.stand](esc(nieuwste ?? ""))}${s.achter ? `. Nog ${s.achter} wijzigingen op te halen` : ""}</small></span><span class="versie-nr">${esc(s.versie ?? "?")}</span></li>`).join("")}</ul>`;
      if (plek.innerHTML !== html) plek.innerHTML = html;
    },
  };
}

export const onderdeel = { maak };
