/**
 * Welke versie draait waar, in één lijst: elke server van je cloud, met de scheidsrechter erbij, en de app op je telefoon. Staat bij Updates
 * (voortgang.js) en bij Software (Waar draai ik). App en webserver van een server gaan altijd samen over op een nieuwe versie; de server meldt
 * die pas als allebei goed gestart zijn. Een telefoon zegt welke app hij heeft zodra je hem opent (src/toestellen).
 */
import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { nieuwer } from "/shared/versie.js";

/** Zo lang niets gehoord: dan weten we niet wat hij nu draait. */
const STIL = 60_000, ACHTER = 100, MINUUT = 60_000;

/** Per server hoe het staat, en het nieuwste wat er ergens draait. */
export function overzicht(c, nu = Date.now()) {
  const v = c.update?.nodes ?? {}, servers = (c.nodes ?? []).filter((n) => v[n.id]);
  const nieuwste = servers.map((n) => v[n.id].version).reduce((a, b) => (!a || nieuwer(b, a) ? b : a), null);
  return { nieuwste, servers: servers.map((n) => {
    const versie = v[n.id].version, stil = !n.isSelf && nu - (n.lastContact ?? 0) > STIL;
    const stand = c.update.running?.current === n.id ? "bezig" : stil ? "stil" : !versie || versie === "?" ? "onbekend" : versie === nieuwste ? "goed" : "oud";
    return { id: n.id, naam: n.place || n.id, rol: n.kind === "witness" ? "Scheidsrechter" : n.isLeader ? "Hoofdserver" : "Reserve", versie, stand, achter: n.kind === "data" && n.lag > ACHTER ? n.lag : 0 };
  }) };
}

const STAND = { goed: () => "Bijgewerkt en doet mee", oud: (n) => `Nog niet op versie ${n}`, bezig: () => "Wordt nu bijgewerkt", stil: () => "Antwoordt niet", onbekend: () => "Versie nog niet bekend" };
const APP = { goed: () => "Bijgewerkt", oud: (n) => `Nog niet op versie ${n}`, onbekend: () => "Open de app één keer, dan staat hier welke versie hij heeft" };
const ICOON = { goed: "vink", stil: "let-op" };

function maak({ api, esc, klapTelefoon }) {
  const telefoon = window.EigenPhone ?? null;
  let apps = [], gevraagd = 0;

  /** De app op deze telefoon zegt het zelf; van je andere telefoons weet de cloud het. */
  const dezeApp = () => { try { return JSON.parse(telefoon?.info() ?? "null")?.version ?? null; } catch { return null; } };
  function appRijen(nieuwste) {
    const hier = dezeApp(), stand = (v) => (!v ? "onbekend" : nieuwer(nieuwste, v) ? "oud" : "goed");
    return [...(hier ? [{ naam: "App op deze telefoon", versie: hier, stand: stand(hier), link: "telefoon" }] : []),
      ...apps.filter((a) => !(hier && a.dit)).map((a) => ({ naam: `App op ${a.naam}`, versie: a.versie, stand: stand(a.versie), link: "toestellen" }))];
  }
  const rij = (stand, naam, link, tekst, versie) => `<li data-stand="${stand}">${icoon(ICOON[stand] ?? "klok")}<span><b><a href="${esc(link)}">${esc(naam)}</a></b><small>${tekst}</small></span><span class="versie-nr">${esc(versie ?? "?")}</span></li>`;
  /** De lijst zelf, uit wat `overzicht` geeft. */
  function lijst({ nieuwste, servers }) {
    return `<ul class="versielijst">${servers.map((s) => rij(s.stand, s.naam, onderdeelLink(s.id), `${s.rol}. ${STAND[s.stand](esc(nieuwste ?? ""))}${s.achter ? `. Nog ${s.achter} wijzigingen op te halen` : ""}`, s.versie)).join("")}${appRijen(nieuwste).map((a) => rij(a.stand, a.naam, `#instellingen/${a.link}`, APP[a.stand](esc(nieuwste ?? "")), a.versie)).join("")}</ul>`;
  }
  /** Haalt hooguit eens per minuut op welke app je telefoons hebben. Lukt het niet, dan blijft staan wat we wisten. */
  async function haalApps() {
    if (Date.now() - gevraagd < MINUUT) return;
    gevraagd = Date.now();
    try { apps = (await api("/api/toestellen/apps")).apps ?? []; } catch { /* een oudere server, of even geen verbinding */ }
  }
  function teken(c) {
    const plek = document.querySelector("#serverVersies"); if (!plek || !c.update?.nodes) return;
    const o = overzicht(c), { servers } = o, goed = servers.filter((s) => s.stand === "goed").length, alles = goed === servers.length;
    const kop = servers.length === 1 ? (alles ? "Je server is bijgewerkt." : "") : alles ? `Alle ${servers.length} servers zijn bijgewerkt en doen mee.` : `${goed} van de ${servers.length} servers zijn klaar.`;
    const html = `${kop ? `<p class="${alles ? "ok" : ""}">${kop}</p>` : ""}${lijst(o)}`;
    if (plek.innerHTML !== html) plek.innerHTML = html;
  }
  // Je eigen app: bij Telefoon meteen het blok App open.
  document.addEventListener("click", (e) => { if (e.target.closest('.versielijst a[href="#instellingen/telefoon"]')) klapTelefoon("App"); });

  return { overzicht, lijst, haalApps, teken: (c) => { teken(c); void haalApps().then(() => teken(c)); } };
}

export const onderdeel = { maak };
