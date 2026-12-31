/**
 * De criteria van een profiel, in groepen op het scherm Profiel. Wat van de eigenaar blijft (grens, zelf doorvoeren, aanbieders, groeien)
 * staat hier niet: geen profiel verandert dat, en het telt niet als aangepast.
 */
export const GROEPEN = [
  ["Als er iets uitvalt", ["uitval", "beslist"]],
  ["Back-ups", ["kopie", "backup"]],
  ["Servers en opslag", ["kracht", "ruimte", "kleiner", "opslag"]],
  ["Kosten en verhuizen", ["prijs", "rust"]],
  ["Wat je eist", ["eigendom", "security", "betrouwbaar", "privacy", "vertrek"]],
  ["Onderhoud", ["onderhoud"]],
  ["Bijwerken", ["wacht", "proef", "rust", "alleen"]],
];

const WACHT = [[0, "Meteen"], [1, "1 dag"], [3, "3 dagen"], [7, "1 week"], [14, "2 weken"]];
const PROEF = [[0, "Niet"], [10, "10 minuten"], [60, "1 uur"], [1440, "1 dag"]];
const RUST = [[1, "1 minuut"], [5, "5 minuten"], [15, "15 minuten"]];
const ALLEEN = [[30, "30 minuten"], [120, "2 uur"], [720, "12 uur"], [1440, "1 dag"]];
const ONDERHOUD = [["regel", "Regel het"], ["ingrepen", "Vraag bij ingrepen"], ["alles", "Vraag alles"]];
const EXTRA = { "": "Geen", zelfde: "In hetzelfde datacenter", ander: "Bij een andere cloud" };
const BIJ = { wacht: ["Eerst aankijken", WACHT], proef: ["Proefdraaien", PROEF], rust: ["Na elke server", RUST], alleen: ["Wachten op een stille server", ALLEEN] };

const opties = (lijst, nu) => lijst.map(([k, naam]) => `<option value="${k}" ${String(k) === String(nu) ? "selected" : ""}>${naam}</option>`).join("");
const naamVan = (lijst, nu) => lijst.find(([k]) => String(k) === String(nu))?.[1] ?? String(nu);

/** Wat er in deze groep anders is dan het profiel. `later` telt als nieuw, niet als eigen aanpassing. */
export function groepVerschil(groep, p, g) {
  const ids = GROEPEN.find(([naam]) => naam === groep)?.[1] ?? [];
  return ids.flatMap((id) => {
    const rij = criterium(id, p, g, groep);
    return rij && rij.nu !== rij.was ? [rij] : [];
  });
}

function criterium(id, p, g, groep) {
  const v = p.voorkeur;
  if (!v || !g) return null;
  if (groep === "Bijwerken" && BIJ[id]) {
    if (!p.bijwerken || !g.bijwerken) return null;
    const [naam, lijst] = BIJ[id], nu = p.bijwerken[id], was = g.bijwerken[id];
    return { id, naam, nu, was, tekst: naamVan(lijst, nu), wasTekst: naamVan(lijst, was), later: !!p.bijwerkenLater, lijst };
  }
  if (id === "onderhoud") {
    if (!p.onderhoud) return null;
    const nu = p.onderhoud.stand, was = g.onderhoud ?? p.onderhoud.vanProfiel;
    return { id, naam: "Vragen bij onderhoud", nu, was, tekst: naamVan(ONDERHOUD, nu), wasTekst: naamVan(ONDERHOUD, was), later: false, lijst: ONDERHOUD };
  }
  const eis = p.criteria?.find((c) => c.id === id);
  if (eis) {
    const nu = p.eisen?.[id] ?? 0, was = g.eisen?.[id] ?? 0;
    return { id, naam: eis.naam, nu, was, tekst: p.wegingen[nu], wasTekst: p.wegingen[was], later: false, lijst: p.wegingen.map((naam, i) => [i, naam]), eis: true };
  }
  const t = p.treden.find((x) => x.id === id);
  if (!t) return null;
  const nu = v[id] ?? 0, was = g.v[id] ?? 0;
  return { id, naam: t.naam, nu, was, tekst: t.opties[nu], wasTekst: t.opties[was], later: (p.later ?? []).includes(id), lijst: t.opties.map((naam, i) => [i, naam]) };
}

/** Eén groep: per criterium de keuze, en als die anders is wat het profiel zou kiezen. */
export function groepHtml({ esc, groep, p, g, bezig }) {
  const rijen = (GROEPEN.find(([naam]) => naam === groep)?.[1] ?? []).map((id) => criterium(id, p, g, groep)).filter(Boolean);
  const extra = groep === "Bijwerken" && g?.bijwerken ? `<p class="muted">Het profiel stelt voor: extra server ${esc(EXTRA[g.bijwerken.extra] ?? "Geen")}. Die gaat niet vanzelf aan. <a href="#nodes">Je cloud bijwerken</a></p>` : "";
  const onderhoud = groep === "Onderhoud" ? `<p class="muted">Losser zetten vraagt je wachtwoord. Dat doe je bij <a href="#instellingen/bewaking">Wat je cloud zelf doet</a>.</p>` : "";
  const aanbieders = groep === "Wat je eist" ? `<p class="muted">Welke aanbieders je cloud mag gebruiken, kies je bij Aanbieders. Dat blijft van jou.</p>` : "";
  return `${rijen.map((r) => `<label class="pf-keuze">${esc(r.naam)}<select name="${esc(r.id)}" data-groep="${esc(groep)}" ${bezig ? "disabled" : ""}>${opties(r.lijst, r.nu)}</select>${r.nu !== r.was ? `<small data-was="${esc(r.id)}">${r.later ? "Dit kwam erbij nadat je koos. " : ""}${esc(g.naam)}: ${esc(r.wasTekst)} <button type="button" class="ghost" data-zetterug="${esc(r.id)}">Terugzetten</button></small>` : ""}</label>`).join("")}${extra}${onderhoud}${aanbieders}`;
}

export const groepStand = (groep, p, g) => {
  const lijst = groepVerschil(groep, p, g), eigen = lijst.filter((x) => !x.later).length, nieuw = lijst.length - eigen;
  return eigen ? `${eigen} aangepast` : nieuw ? `${nieuw} nieuw` : "";
};
